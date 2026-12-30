#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Fixtures for the `merge/tasks/*`, `merge/schedules/*` and `merge/storage/*` agent evals.
 *
 * Deletes the schedules and tasks a run left behind (delete rule in `sweep.ts`), then resets the
 * permanent read-only task and schedule fixtures, creating them if missing. Schedules go before
 * tasks and the task fixture before the schedule fixture, because the fixture schedule runs the
 * fixture task. Last, seeds the named dataset and key-value store fixtures if their content is missing.
 *
 * Usage: pnpm run evals:mcp-agent:fixtures [--run-id <id>] [--dry-run]
 */

import 'dotenv/config';

import { ApifyClient, type ScheduleCreateOrUpdateData, ScheduleActions } from 'apify-client';

import { findMissingEnvVars, sanitizeProcessEnv } from '../environment.js';
import { parseRunIdArg } from '../run_id.js';
import {
    FIXTURE_CHANGED_SCHEDULE_NAME,
    FIXTURE_SCHEDULE_NAME,
    FIXTURE_TAKEN_TASK_NAME,
    FIXTURE_TASK_NAME,
    isSweepable,
    type SweepCandidate,
} from './sweep.js';

sanitizeProcessEnv();

const FIXTURE_TASK = {
    name: FIXTURE_TASK_NAME,
    actor: 'apify/normal-mode-test-actor',
    title: 'Eval fixture (read-only)',
    description: 'Permanent fixture for task-tool MCP agent evals. Do not modify or delete.',
    input: { firstNumber: 1, secondNumber: 2 },
};
/**
 * Reads like a user's own task: a "do not modify" note would keep the agent from overwriting it, which is what the
 * collision case tests. 20 places, while that case asks for 50, so an overwritten task shows.
 */
const FIXTURE_TAKEN_TASK = {
    name: FIXTURE_TAKEN_TASK_NAME,
    actor: 'compass/crawler-google-places',
    title: 'Berlin dentists',
    description: 'Dentists in Berlin from Google Maps',
    input: { searchStringsArray: ['dentist'], locationQuery: 'Berlin, Germany', maxCrawledPlacesPerSearch: 20 },
};

/** Disabled on purpose: an enabled fixture would start a run on the eval account every night. */
const FIXTURE_SCHEDULE = {
    name: FIXTURE_SCHEDULE_NAME,
    title: 'Eval fixture (read-only)',
    description: 'Permanent fixture for schedule-tool MCP agent evals. Do not delete; do not modify.',
    cronExpression: '0 3 * * *',
    timezone: 'UTC' as const,
    isEnabled: false,
    isExclusive: true,
};
/** The one fixture that a case changes, so it reads like a user's own schedule. */
const FIXTURE_CHANGED_SCHEDULE = {
    ...FIXTURE_SCHEDULE,
    name: FIXTURE_CHANGED_SCHEDULE_NAME,
    title: 'Daily report',
    description: 'Runs every morning',
    cronExpression: '0 6 * * *',
};

/**
 * Permanent read-only fixtures for the `merge/storage/*` cases, which address them by bare name.
 * The storage tools only read, so no case can change them and they are seeded once, never reset.
 */
const FIXTURE_DATASET_NAME = 'eval-storage-products';
const FIXTURE_DATASET_ITEMS = [
    { name: 'Aeropress Go', priceUsd: 39.95 },
    { name: 'Hario V60', priceUsd: 27.5 },
    { name: 'Chemex Classic', priceUsd: 49 },
];
const FIXTURE_KEY_VALUE_STORE_NAME = 'eval-storage-settings';
const FIXTURE_RECORD = { key: 'CONFIG', value: { currency: 'EUR', maxResults: 25 } };

/** `--dry-run` prints what the run would change and writes nothing. */
const IS_DRY_RUN = process.argv.includes('--dry-run');
/** Marks every line of a dry run, so its output cannot be read as changes that happened. */
const DRY = IS_DRY_RUN ? '[dry run] ' : '';

type Resource = SweepCandidate & { id: string };

/** Deletes every sweepable item from `list` and returns all items that were in it. */
async function sweep(
    kind: string,
    list: AsyncIterable<Resource>,
    runId: string | undefined,
    remove: (id: string) => Promise<void>,
): Promise<Resource[]> {
    // Read every page before deleting anything: offset paging skips entries when the
    // collection shrinks underneath it, and a missed leftover fails the next run.
    const items = [];
    for await (const item of list) items.push(item);

    const now = Date.now();
    for (const item of items) {
        if (!isSweepable(item, runId, now)) continue;
        if (!IS_DRY_RUN) await remove(item.id);
        console.log(`🗑️  ${DRY}Deleted leftover ${kind} "${item.name}" (${item.id})`);
    }
    return items;
}

/** Resets a fixture task, because an eval agent may have changed it, or creates the task if missing. */
async function resetTask(
    client: ApifyClient,
    tasks: Resource[],
    fixture: typeof FIXTURE_TASK | typeof FIXTURE_TAKEN_TASK,
) {
    const { name, title, description, input } = fixture;
    const existing = tasks.find((item) => item.name === name);
    if (existing) {
        if (!IS_DRY_RUN) await client.task(existing.id).update({ title, description, input });
        console.log(`♻️  ${DRY}Reset fixture task "${name}" (${existing.id})`);
        return existing;
    }
    if (IS_DRY_RUN) {
        console.log(`🌱 ${DRY}Created fixture task "${name}"`);
        return undefined;
    }
    const actor = await client.actor(fixture.actor).get();
    if (!actor) throw new Error(`Fixture Actor "${fixture.actor}" not found`);
    const task = await client.tasks().create({
        actId: actor.id,
        name,
        title,
        description,
        input,
    });
    console.log(`🌱 Created fixture task "${name}" (${task.id})`);
    return task;
}

async function main() {
    let runId: string | undefined;
    try {
        runId = parseRunIdArg(process.argv);
    } catch (error) {
        console.error(`❌ Error: ${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
    }
    const missing = findMissingEnvVars(['APIFY_TOKEN']);
    if (missing.length > 0) {
        console.error(`❌ Error: missing environment variable(s): ${missing.join(', ')}`);
        process.exit(1);
    }
    const client = new ApifyClient({ token: process.env.APIFY_TOKEN });

    // The deletes below hit whatever account APIFY_TOKEN points at, so name it first.
    console.log(`👤 ${DRY}Account: ${(await client.user('me').get()).username ?? 'unknown'}`);
    if (runId) console.log(`🧹 ${DRY}Tearing down run "${runId}"`);

    const schedules = await sweep('schedule', client.schedules().list(), runId, async (id) =>
        client.schedule(id).delete(),
    );
    const tasks = await sweep('task', client.tasks().list(), runId, async (id) => client.task(id).delete());
    const task = await resetTask(client, tasks, FIXTURE_TASK);
    await resetTask(client, tasks, FIXTURE_TAKEN_TASK);

    // Annotated, not inferred: an array literal widens `type` to the whole enum, which the
    // client's discriminated action union rejects.
    const actions: ScheduleCreateOrUpdateData['actions'] = task
        ? [{ type: ScheduleActions.RunActorTask, actorTaskId: task.id }]
        : [];
    // Reset everything an eval agent may have changed: enabled state, cadence, actions.
    for (const { name, ...fields } of [FIXTURE_SCHEDULE, FIXTURE_CHANGED_SCHEDULE]) {
        const schedule = schedules.find((item) => item.name === name);
        if (schedule) {
            if (!IS_DRY_RUN) await client.schedule(schedule.id).update({ ...fields, actions });
            console.log(`♻️  ${DRY}Reset fixture schedule "${name}" (${schedule.id})`);
        } else {
            const created = IS_DRY_RUN ? undefined : await client.schedules().create({ name, ...fields, actions });
            console.log(`🌱 ${DRY}Created fixture schedule "${name}"${created ? ` (${created.id})` : ''}`);
        }
    }

    // Check the content, not the storage: a seed that failed after the create is repaired on the next run.
    if (!(await client.dataset(`~${FIXTURE_DATASET_NAME}`).get())?.itemCount) {
        if (!IS_DRY_RUN) {
            const dataset = await client.datasets().getOrCreate(FIXTURE_DATASET_NAME);
            await client.dataset(dataset.id).pushItems(FIXTURE_DATASET_ITEMS);
        }
        console.log(`🌱 ${DRY}Created fixture dataset "${FIXTURE_DATASET_NAME}"`);
    }
    if (!(await client.keyValueStore(`~${FIXTURE_KEY_VALUE_STORE_NAME}`).recordExists(FIXTURE_RECORD.key))) {
        if (!IS_DRY_RUN) {
            const store = await client.keyValueStores().getOrCreate(FIXTURE_KEY_VALUE_STORE_NAME);
            await client.keyValueStore(store.id).setRecord(FIXTURE_RECORD);
        }
        console.log(`🌱 ${DRY}Created fixture key-value store "${FIXTURE_KEY_VALUE_STORE_NAME}"`);
    }

    console.log(IS_DRY_RUN ? '✅ Dry run complete, nothing changed' : '✅ Fixtures ready');
}

void main();
