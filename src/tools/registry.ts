/**
 * Tool categories and their associated tools.
 * This file is separate from index.ts to avoid circular dependencies.
 *
 * Tools within each category are ordered by the typical workflow:
 * search/discover → get details → execute → check status → get results
 *
 * The final tool ordering presented to MCP clients is determined by tools-loader.ts,
 * which also auto-injects run/storage tools (AUTO_INJECTED_TOOLS) right after call-actor.
 *
 * Apps vs default mode invariant:
 * Only `*-widget` tools differ between modes — they live in `tools/widgets/` and render an
 * interactive UI element. All non-widget tools (`call-actor`, `get-actor-run`, direct actor
 * tools, `search-actors`, `fetch-actor-details`) share a single implementation across modes.
 * Do NOT add per-mode runtime variants for non-widget tools.
 */
import { HELPER_TOOLS, type HelperToolName } from '../const.js';
import type { ToolEntry } from '../types.js';
import { SERVER_MODE } from '../types.js';
import { callActor } from './actors/call_actor.js';
import { callActorMcpTool } from './actors/call_actor_mcp_tool.js';
import { deleteActor } from './actors/delete_actor.js';
import { fetchActorDetails } from './actors/fetch_actor_details.js';
import { fetchActorMcpToolList } from './actors/fetch_actor_mcp_tool_list.js';
import { getActorList } from './actors/get_actor_list.js';
import { searchActors } from './actors/search_actors.js';
import { sendServerActorRequest } from './actors/send_server_actor_request.js';
import { apifyApiDetails } from './api/apify_api_details.js';
import { apifyApiRead } from './api/apify_api_read.js';
import { apifyApiSearch } from './api/apify_api_search.js';
import { apifyApiWrite } from './api/apify_api_write.js';
import { buildActor } from './builds/build_actor.js';
import { getActorBuild } from './builds/get_actor_build.js';
import { getActorBuildList } from './builds/get_actor_build_list.js';
import { getActorBuildLog } from './builds/get_actor_build_log.js';
import { reportProblem } from './dev/report_problem.js';
import { fetchApifyDocs } from './docs/fetch_apify_docs.js';
import { searchApifyDocs } from './docs/search_apify_docs.js';
import { deleteActorEnvVar } from './env_vars/delete_actor_env_var.js';
import { getActorEnvVarList } from './env_vars/get_actor_env_var_list.js';
import { setActorEnvVar } from './env_vars/set_actor_env_var.js';
import { abortActorRun } from './runs/abort_actor_run.js';
import { getActorRun } from './runs/get_actor_run.js';
import { getActorRunList } from './runs/get_actor_run_list.js';
import { getActorRunLog } from './runs/get_actor_run_log.js';
import { createSchedule } from './schedules/create_schedule.js';
import { deleteSchedule } from './schedules/delete_schedule.js';
import { getSchedule } from './schedules/get_schedule.js';
import { updateSchedule } from './schedules/update_schedule.js';
import { getDataset } from './storage/get_dataset.js';
import { getDatasetItems } from './storage/get_dataset_items.js';
import { getDatasetList } from './storage/get_dataset_list.js';
import { getDatasetSchema } from './storage/get_dataset_schema.js';
import { getKeyValueStore } from './storage/get_key_value_store.js';
import { getKeyValueStoreKeys } from './storage/get_key_value_store_keys.js';
import { getKeyValueStoreList } from './storage/get_key_value_store_list.js';
import { getKeyValueStoreRecord } from './storage/get_key_value_store_record.js';
import { callActorTask } from './tasks/call_actor_task.js';
import { createActorTask } from './tasks/create_actor_task.js';
import { getActorTask } from './tasks/get_actor_task.js';
import { publishActorTask } from './tasks/publish_actor_task.js';
import { unpublishActorTask } from './tasks/unpublish_actor_task.js';
import { updateActorTask } from './tasks/update_actor_task.js';
import { createActor } from './versions/create_actor.js';
import { createActorVersion } from './versions/create_actor_version.js';
import { deleteActorVersion } from './versions/delete_actor_version.js';
import { getActorVersion } from './versions/get_actor_version.js';
import { updateActorVersion } from './versions/update_actor_version.js';
import { callActorWidget } from './widgets/call_actor_widget.js';
import { fetchActorDetailsWidget } from './widgets/fetch_actor_details_widget.js';
import { getActorRunWidget } from './widgets/get_actor_run_widget.js';
import { searchActorsWidget } from './widgets/search_actors_widget.js';

/** Unified tool category definitions — single source of truth. */
export const toolCategories = {
    actors: [
        searchActors,
        fetchActorDetails,
        callActor,
        fetchActorMcpToolList,
        callActorMcpTool,
        sendServerActorRequest,
    ],
    docs: [searchApifyDocs, fetchApifyDocs],
    runs: [getActorRun, getActorRunList, getActorRunLog, abortActorRun],
    storage: [
        getDataset,
        getDatasetItems,
        getDatasetSchema,
        getKeyValueStore,
        getKeyValueStoreKeys,
        getKeyValueStoreRecord,
        getDatasetList,
        getKeyValueStoreList,
    ],
    tasks: [createActorTask, getActorTask, updateActorTask, callActorTask, publishActorTask, unpublishActorTask],
    schedules: [createSchedule, getSchedule, updateSchedule, deleteSchedule],
    builds: [getActorBuild, getActorBuildLog, getActorBuildList, buildActor],
    versions: [getActorVersion, createActor, updateActorVersion, createActorVersion, deleteActorVersion],
    'env-vars': [getActorEnvVarList, setActorEnvVar, deleteActorEnvVar],
    api: [apifyApiSearch, apifyApiDetails, apifyApiRead, apifyApiWrite],
    dev: [reportProblem],
} satisfies Record<string, ToolEntry[]>;

/**
 * Canonical list of all tool category names, derived from toolCategories keys.
 */
export const CATEGORY_NAMES = Object.keys(toolCategories) as (keyof typeof toolCategories)[];

/** Set of known category names for O(1) membership checks. */
export const CATEGORY_NAME_SET: ReadonlySet<string> = new Set<string>(CATEGORY_NAMES);

/** Map from category name to an array of resolved tool entries. */
export type ToolCategoryMap = Record<(typeof CATEGORY_NAMES)[number], ToolEntry[]>;

/** Fresh copy of every category's tools. `mode` is unused (no category tool varies by mode) but stays in the `internals.js` signature. */
export function getCategoryTools(_mode: SERVER_MODE = SERVER_MODE.DEFAULT): ToolCategoryMap {
    return Object.fromEntries(CATEGORY_NAMES.map((name) => [name, [...toolCategories[name]]])) as ToolCategoryMap;
}

export const toolCategoriesEnabledByDefault: (typeof CATEGORY_NAMES)[number][] = ['actors', 'docs'];

/** Every widget, paired or not — for direct `?tools=` selection and internal-name classification in tools_loader.ts. */
export const ALL_WIDGET_TOOLS: readonly ToolEntry[] = [
    searchActorsWidget,
    fetchActorDetailsWidget,
    callActorWidget,
    getActorRunWidget,
];

/**
 * Non-widget tools in no category: never served by default or by a category, only when named in
 * `tools=`, in every mode. Temporary: `get-actor-list` returns to a category once evals cover it.
 * `delete-actor` stays here: it deletes Actors permanently, so a session gets it only by asking for it.
 */
export const UNCATEGORIZED_TOOLS: readonly ToolEntry[] = [getActorList, deleteActor];

/**
 * Apps-mode auto-pairing: a widget is added iff its base tool is present — see
 * `getToolsForServerMode` in tools_loader.ts. `call-actor`/`get-actor-run` widgets don't pair (low
 * usage); they stay directly selectable via `ALL_WIDGET_TOOLS`.
 *
 * Pairing is one-way (base → widget): selecting a widget alone never auto-brings its base.
 */
export const WIDGET_BY_BASE_TOOL: ReadonlyMap<HelperToolName, ToolEntry> = new Map([
    [HELPER_TOOLS.STORE_SEARCH, searchActorsWidget],
    [HELPER_TOOLS.ACTOR_GET_DETAILS, fetchActorDetailsWidget],
]);
