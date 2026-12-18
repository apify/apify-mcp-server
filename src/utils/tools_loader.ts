/**
 * Two-phase tool loading: {@link getActors} fetches Actor metadata (async, mode-agnostic);
 * {@link loadToolsFromInput} runs both in sequence.
 */

import type { ApifyClient } from 'apify-client';

import log from '@apify/log';

import { defaults, HELPER_TOOLS, type HelperToolName, RENAMED_TOOL_NAMES, RETIRED_SELECTOR_NAMES } from '../const.js';
import { actorNameToToolName } from '../tools/actor_tool_naming.js';
import { sendFeedback } from '../tools/dev/send_feedback.js';
import { getActorsAsTools } from '../tools/index.js';
import {
    ALL_WIDGET_TOOLS,
    CATEGORY_NAME_SET,
    CATEGORY_NAMES,
    getCategoryTools,
    toolCategoriesEnabledByDefault,
    UNCATEGORIZED_TOOLS,
    WIDGET_BY_BASE_TOOL,
} from '../tools/registry.js';
import { abortActorRun } from '../tools/runs/abort_actor_run.js';
import { getActorRun } from '../tools/runs/get_actor_run.js';
import { getDatasetItems } from '../tools/storage/get_dataset_items.js';
import { getKeyValueStoreRecord } from '../tools/storage/get_key_value_store_record.js';
import type { Input, ToolCategory, ToolEntry } from '../types.js';
import { SERVER_MODE, TOOL_TYPE } from '../types.js';
import { compileSchema } from './ajv.js';
import { extractActorId } from './tools.js';

/**
 * The order follows the run workflow. These tools can reach a session without their categories,
 * so describe what each returns directly and gate any sibling tool names.
 */
export const AUTO_INJECTED_TOOLS: readonly ToolEntry[] = [
    getActorRun,
    getDatasetItems,
    getKeyValueStoreRecord,
    abortActorRun,
] as const;

const ACTOR_PLACEHOLDER_NAME = '__actor-placeholder__';

// All internal tool names. Selectors matching these are not treated as Actor IDs.
const ALL_INTERNAL_TOOL_NAMES: Set<string> = (() => {
    const names = new Set<string>();
    const categories = getCategoryTools();
    for (const name of CATEGORY_NAMES) {
        for (const tool of categories[name]) names.add(tool.name);
    }
    for (const tool of UNCATEGORIZED_TOOLS) names.add(tool.name);
    // Widgets live in no category — ALL_WIDGET_TOOLS covers every widget, paired or not.
    for (const widget of ALL_WIDGET_TOOLS) names.add(widget.name);
    return names;
})();

type NormalizedInput = {
    /**
     * Trimmed, non-empty selectors with `RETIRED_SELECTOR_NAMES` dropped and `RENAMED_TOOL_NAMES` mapped to the
     * current name. `undefined` when `input.tools` was not given; `[]` when it was empty or held only retired names,
     * which both phases treat alike.
     */
    selectors: string[] | undefined;
    /** `true` when `input.actors` was explicitly empty (`[]` or `''`). */
    actorsExplicitlyEmpty: boolean;
};

/** Shared by both loader phases so they read `input.tools` and `input.actors` the same way. */
function normalizeInput(input: Input): NormalizedInput {
    const raw = input.tools;
    const selectors =
        raw === undefined
            ? undefined
            : (Array.isArray(raw) ? raw : [raw])
                  .map(String)
                  .map((s) => s.trim())
                  .filter((s) => s !== '' && !RETIRED_SELECTOR_NAMES.has(s))
                  .map((s) => RENAMED_TOOL_NAMES.get(s) ?? s);
    return {
        selectors,
        actorsExplicitlyEmpty: input.actors === '' || (Array.isArray(input.actors) && input.actors.length === 0),
    };
}

/** send-feedback's only category — selecting it is the same opt-in as the literal name. */
const SEND_FEEDBACK_CATEGORY = 'dev' satisfies ToolCategory;

/**
 * True when `input` explicitly names send-feedback or `dev` — lifts the client blocklist below.
 * A `toolNamesToInput` restore counts: it can only list tools the session was already served.
 */
export function isSendFeedbackExplicitlySelected(input: Input): boolean {
    const { selectors } = normalizeInput(input);
    return selectors?.some((sel) => sel === HELPER_TOOLS.FEEDBACK_SEND || sel === SEND_FEEDBACK_CATEGORY) ?? false;
}

/**
 * Resolve the Actor names (`username/name`) to fetch. A selector is an Actor name when it is neither
 * a category nor an internal tool of any mode, so the result does not depend on `SERVER_MODE`.
 * Without selectors and explicit actors the defaults apply, or nothing when `actors` was set empty.
 */
export function resolveActorsToLoad(input: Input): string[] {
    const { selectors, actorsExplicitlyEmpty } = normalizeInput(input);

    const actorSelectorsFromTools: string[] = [];
    if (selectors !== undefined) {
        for (const sel of selectors) {
            if (CATEGORY_NAME_SET.has(sel)) continue;
            if (ALL_INTERNAL_TOOL_NAMES.has(sel)) continue;
            actorSelectorsFromTools.push(sel);
        }
    }

    let actorsFromField: string[] | undefined;
    if (input.actors === undefined) {
        actorsFromField = undefined;
    } else if (Array.isArray(input.actors)) {
        actorsFromField = input.actors;
    } else {
        actorsFromField = [input.actors];
    }

    if (actorsFromField !== undefined) return actorsFromField;
    if (actorSelectorsFromTools.length > 0) return actorSelectorsFromTools;
    if (selectors === undefined) {
        // No selectors supplied: use defaults unless actors were explicitly empty
        return actorsExplicitlyEmpty ? [] : defaults.actors;
    }
    // Selectors provided but none are actors => do not load defaults
    return [];
}

/**
 * Fetch Actor tool entries for all Actor names in `input`.
 */
export async function getActors(input: Input, apifyClient: ApifyClient): Promise<ToolEntry[]> {
    const actorNames = resolveActorsToLoad(input);
    if (actorNames.length === 0) return [];
    const { tools } = await getActorsAsTools(actorNames, apifyClient);
    const toolsByName = new Map<string, ToolEntry>();
    for (const tool of tools) {
        // An Actor listed twice (by name and by ID) keeps its first copy, as the cache can hold two versions.
        const existing = toolsByName.get(tool.name);
        if (existing && extractActorId(existing) === extractActorId(tool)) continue;
        storeTool(toolsByName, tool);
    }
    return [...toolsByName.values()];
}

/**
 * Stores `tool` under its name unless another Actor's tool holds that name. Two Actors can map to one tool name
 * (`my.org/my-actor` and `my-dot-org/my-actor` both give `my-dot-org--my-actor`), and the first one keeps it.
 */
export function storeTool(tools: Map<string, ToolEntry>, tool: ToolEntry): void {
    const existing = tools.get(tool.name);
    if (existing && 'actorId' in existing && 'actorId' in tool && existing.actorId !== tool.actorId) {
        log.warning('Tool name is taken by another Actor, skipping the tool', {
            toolName: tool.name,
            actorFullName: tool.actorFullName,
            loadedActorFullName: existing.actorFullName,
        });
        return;
    }
    tools.set(tool.name, tool);
}

/** Build a restore {@link Input} from concrete tool names: internal names → `tools`, actor names → `actors`. */
export function toolNamesToInput(toolNames: string[]): Input {
    const internalToolNames: string[] = [];
    const actorToolNames: string[] = [];

    for (const storedName of toolNames) {
        const toolName = RENAMED_TOOL_NAMES.get(storedName) ?? storedName;
        // A retired name in a restored session (e.g. a pre-cutoff `add-actor`) is inert: drop it
        // rather than misroute it to `actors`, where it would trigger a fetch for a nonexistent Actor.
        if (RETIRED_SELECTOR_NAMES.has(toolName)) continue;
        if (ALL_INTERNAL_TOOL_NAMES.has(toolName)) {
            internalToolNames.push(toolName);
        } else {
            actorToolNames.push(toolName);
        }
    }

    const input: Input = {
        tools: internalToolNames,
    };

    if (actorToolNames.length > 0) {
        input.actors = actorToolNames;
    }

    return input;
}

const WITHOUT_USE_CASE_FIELD = new WeakMap<ToolEntry, ToolEntry>();

/**
 * `tool` without its `useCase` input (the search tools' Store search context), for a client that
 * is not offered it; a tool without the field is returned as is. Built once per tool: the served
 * schema and a validator that strips `useCase` should such a client send it anyway.
 */
export function withoutUseCaseField(tool: ToolEntry): ToolEntry {
    const { useCase, ...properties } = tool.inputSchema.properties ?? {};
    // A `useCase` of an Actor or proxied MCP tool is its own input, and `compileSchema` is not for untrusted schemas.
    if (!useCase || tool.type !== TOOL_TYPE.INTERNAL) return tool;
    let served = WITHOUT_USE_CASE_FIELD.get(tool);
    if (!served) {
        const inputSchema = { ...tool.inputSchema, properties };
        served = { ...tool, inputSchema, ajvValidate: compileSchema(inputSchema) };
        WITHOUT_USE_CASE_FIELD.set(tool, served);
    }
    return served;
}

/**
 * Compose the final tool list from pre-fetched actor tools and the original input for the given mode.
 */
export function getToolsForServerMode(
    input: Input,
    actorTools: ToolEntry[],
    mode: SERVER_MODE = SERVER_MODE.DEFAULT,
): ToolEntry[] {
    // Build mode-resolved categories — tools are already the correct variant for this mode
    const categories = getCategoryTools(mode);

    const { selectors, actorsExplicitlyEmpty } = normalizeInput(input);

    // Build mode-specific tool-by-name map for individual tool selection
    const toolsByName = new Map<string, ToolEntry>();
    for (const name of CATEGORY_NAMES) {
        for (const tool of categories[name]) {
            toolsByName.set(tool.name, tool);
        }
    }
    for (const tool of UNCATEGORIZED_TOOLS) toolsByName.set(tool.name, tool);
    // Widgets are apps-only and not in any category; include every widget (paired or not) for
    // direct `?tools=` selection.
    if (mode === SERVER_MODE.APPS) {
        for (const widget of ALL_WIDGET_TOOLS) {
            toolsByName.set(widget.name, widget);
        }
    }

    // Walk selectors for internal picks (mode-specific). Actor-name classification
    // happened in `resolveActorsToLoad`; we don't need to partition again here.
    const internalSelections: ToolEntry[] = [];
    if (selectors !== undefined && selectors.length > 0) {
        for (const sel of selectors) {
            const categoryTools = CATEGORY_NAME_SET.has(sel) ? categories[sel as ToolCategory] : undefined;
            if (categoryTools) {
                internalSelections.push(...categoryTools);
                continue;
            }
            const internalByName = toolsByName.get(sel);
            if (internalByName) {
                internalSelections.push(internalByName);
                continue;
            }
            // Internal tool from another mode → skip silently (getActors already
            // routed it away from actor names).
            if (ALL_INTERNAL_TOOL_NAMES.has(sel)) {
                log.debug(`Skipping selector "${sel}" — it is an internal tool from another mode (current: "${mode}")`);
            }
            // Else: selector was an Actor name; it's already in `actorTools`.
        }
    }

    // Compose final tool list
    const result: ToolEntry[] = [];

    // Internal tools
    if (selectors !== undefined) {
        result.push(...internalSelections);
    } else if (!actorsExplicitlyEmpty) {
        // Use mode-resolved default categories
        for (const cat of toolCategoriesEnabledByDefault) {
            result.push(...categories[cat]);
        }
        // send-feedback is default-served but lives in the `dev` category (not a default category),
        // so inject it here for the default (no-selectors) case. Server-side servability gating
        // (telemetry on + client allowed + client known) still applies downstream in
        // composeToolsForClient; this only puts it in the default candidate set.
        result.push(sendFeedback);
    }

    // Actor tools (pre-fetched, mode-agnostic)
    if (actorTools.length > 0) {
        result.push(...actorTools);
    }

    /**
     * Auto-inject run-status and storage tools when a tool that starts or reads a run is present.
     * Insert them right after call-actor (or appended at the end when call-actor is absent) so the
     * default tool list reads in workflow order: call → get-actor-run → get-dataset-items →
     * get-key-value-store-record → abort-actor-run. If the user explicitly selected these tools
     * via category before `actors`, the de-dup pass below preserves their selector order.
     */
    const resultNames = new Set(result.map((entry) => entry.name));
    const hasActorTools = result.some((entry) => entry.type === TOOL_TYPE.ACTOR);
    // get-actor-run's nextStep templates point at get-dataset-items/get-key-value-store-record.
    const hasGetActorRun = resultNames.has(HELPER_TOOLS.ACTOR_RUNS_GET);
    // call-actor-widget starts a run, same as call-actor, so it also wants the bundle.
    const hasCallActorWidget = resultNames.has(HELPER_TOOLS.ACTOR_CALL_WIDGET);
    // get-actor-run-widget calls get-dataset-items internally for its own preview fetch.
    const hasGetActorRunWidget = resultNames.has(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);

    // call-actor, call-actor-task, direct Actor tools and get-actor-run are the non-widget run tools; any
    // of them justifies the full bundle. get-actor-run-widget alone skips get-actor-run (it polls itself);
    // call-actor-widget alone still gets it.
    const hasNonWidgetRunTool =
        resultNames.has(HELPER_TOOLS.ACTOR_CALL) ||
        resultNames.has(HELPER_TOOLS.ACTOR_TASK_CALL) ||
        hasActorTools ||
        hasGetActorRun;
    let toolsToInject: readonly ToolEntry[] = [];
    if (hasNonWidgetRunTool) {
        toolsToInject = AUTO_INJECTED_TOOLS;
    } else if (hasGetActorRunWidget) {
        toolsToInject = AUTO_INJECTED_TOOLS.filter((tool) => tool.name !== HELPER_TOOLS.ACTOR_RUNS_GET);
    } else if (hasCallActorWidget) {
        toolsToInject = AUTO_INJECTED_TOOLS;
    }

    if (toolsToInject.length > 0) {
        const callActorIndex = result.findIndex((entry) => entry.name === HELPER_TOOLS.ACTOR_CALL);
        if (callActorIndex !== -1) {
            result.splice(callActorIndex + 1, 0, ...toolsToInject);
        } else {
            result.push(...toolsToInject);
        }
    }

    // Apps mode: append a widget tool for each base tool already in the result.
    // Runs after the get-actor-run auto-inject, so an auto-injected base still
    // brings its widget sibling.
    if (mode === SERVER_MODE.APPS) {
        for (const entry of [...result]) {
            const widget = WIDGET_BY_BASE_TOOL.get(entry.name as HelperToolName);
            // Push unconditionally; any duplicates are stripped by the de-dup pass below.
            if (widget) result.push(widget);
        }
    }

    // De-duplicate by tool name for safety
    const seen = new Set<string>();
    return result.filter((entry) => !seen.has(entry.name) && seen.add(entry.name));
}

/** Resolve the tool names composition will serve without fetching Actor metadata. */
export function resolveToolNamesFromInput(input: Input, mode: SERVER_MODE = SERVER_MODE.DEFAULT): Set<string> {
    const actorNames = resolveActorsToLoad(input);
    // Composition reads only type and name from Actor entries; the placeholder triggers its shared injection rules.
    const actorTools =
        actorNames.length > 0 ? ([{ type: TOOL_TYPE.ACTOR, name: ACTOR_PLACEHOLDER_NAME }] as ToolEntry[]) : [];
    const toolNames = new Set(getToolsForServerMode(input, actorTools, mode).map((tool) => tool.name));
    toolNames.delete(ACTOR_PLACEHOLDER_NAME);

    for (const actorName of actorNames) {
        if (actorName.indexOf('/') > 0 || actorName.indexOf('~') > 0) toolNames.add(actorNameToToolName(actorName));
    }
    return toolNames;
}

/** Convenience wrapper: {@link getActors} + {@link getToolsForServerMode} in sequence. */
export async function loadToolsFromInput(
    input: Input,
    apifyClient: ApifyClient,
    mode: SERVER_MODE = SERVER_MODE.DEFAULT,
): Promise<ToolEntry[]> {
    const actorTools = await getActors(input, apifyClient);
    return getToolsForServerMode(input, actorTools, mode);
}
