/**
 * Exports used by this package's test kit. The hosted server's tests import the separate `./test-kit` entry point.
 */

import {
    HELPER_TOOLS,
    MAX_INLINE_BYTES,
    MAX_LIMIT_WITH_INPUT_SCHEMA,
    SERVER_MODE_AUTO_DETECTION_ENABLED,
} from './const.js';
import { RESOURCE_MIME_TYPE } from './resources/widgets.js';
import { toolCategoriesEnabledByDefault } from './tools/index.js';
import { UNCATEGORIZED_TOOLS } from './tools/registry.js';
import { actorRunOutputSchema } from './tools/structured_output_schemas.js';
import type { SERVER_MODE, TelemetryEnv, ToolEntry } from './types.js';
import { APIFY_ACTOR_RUN_META_KEY } from './utils/mcp.js';
import { AUTO_INJECTED_TOOLS } from './utils/tools_loader.js';

export {
    HELPER_TOOLS,
    MAX_INLINE_BYTES,
    MAX_LIMIT_WITH_INPUT_SCHEMA,
    SERVER_MODE_AUTO_DETECTION_ENABLED,
    RESOURCE_MIME_TYPE,
    toolCategoriesEnabledByDefault,
    UNCATEGORIZED_TOOLS,
    actorRunOutputSchema,
    type SERVER_MODE,
    type TelemetryEnv,
    type ToolEntry,
    APIFY_ACTOR_RUN_META_KEY,
    AUTO_INJECTED_TOOLS,
};
