# Changelog

All notable changes to this project will be documented in this file.

<!-- git-cliff-unreleased-start -->
## 0.25.4 - **not yet released**

### 🚀 Features

- **evals:** Show the merge judge the tool results ([#2142](https://github.com/apify/apify-mcp-server/pull/2142)) ([bc25001](https://github.com/apify/apify-mcp-server/commit/bc25001bb7207800a0dac2db52ea3ceaf76a64c8)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Report get-actor-run API failures by their real cause ([#2114](https://github.com/apify/apify-mcp-server/pull/2114)) ([64e3559](https://github.com/apify/apify-mcp-server/commit/64e355999c9dee978ac9bdc3191d6a71d8341639)) by [@jirispilka](https://github.com/jirispilka), closes [#1923](https://github.com/apify/apify-mcp-server/issues/1923)
- Point record listing to get-key-value-store-keys ([#2105](https://github.com/apify/apify-mcp-server/pull/2105)) ([f17dacc](https://github.com/apify/apify-mcp-server/commit/f17dacc364da0fe674946a6626f5449819cb5e54)) by [@jirispilka](https://github.com/jirispilka)
- Say that the web search query input is an object ([#2146](https://github.com/apify/apify-mcp-server/pull/2146)) ([053c7b3](https://github.com/apify/apify-mcp-server/commit/053c7b39876e03e6804521acc6e3bb971622f4b9)) by [@jirispilka](https://github.com/jirispilka)
- Point rejected tokens to OAuth in tool and resource errors ([#2136](https://github.com/apify/apify-mcp-server/pull/2136)) ([67921de](https://github.com/apify/apify-mcp-server/commit/67921dedc9eead3c84604aa42b4342522a42d13f)) by [@jirispilka](https://github.com/jirispilka)
- Return a task&#x27;s memory, timeout and build from the task tools ([#2159](https://github.com/apify/apify-mcp-server/pull/2159)) ([aed3866](https://github.com/apify/apify-mcp-server/commit/aed3866126f2f19435366037df5f5d9b6deeca24)) by [@jirispilka](https://github.com/jirispilka)
- Return the Actor&#x27;s name with a saved task ([#2164](https://github.com/apify/apify-mcp-server/pull/2164)) ([7fb18a6](https://github.com/apify/apify-mcp-server/commit/7fb18a61f20c171d65b67ad0c45f7aed0d5e7bd3)) by [@jirispilka](https://github.com/jirispilka)
- Point agents to the right tool for records, types and source ([#2171](https://github.com/apify/apify-mcp-server/pull/2171)) ([801a4f1](https://github.com/apify/apify-mcp-server/commit/801a4f1b2a3c262dde7fc9402cf72707894a5862)) by [@jirispilka](https://github.com/jirispilka)


<!-- git-cliff-unreleased-end -->
## [0.25.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.25.3) (2026-12-23)

### 🚀 Features

- Stop Website Content Crawler retries for client=openai ([#2109](https://github.com/apify/apify-mcp-server/pull/2109)) ([e2f9606](https://github.com/apify/apify-mcp-server/commit/e2f9606827476037368923a932fd4ce8dd1a80d9)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Keep csp off widget tool metadata, test MCP Apps rules ([#1965](https://github.com/apify/apify-mcp-server/pull/1965)) ([4bfeeda](https://github.com/apify/apify-mcp-server/commit/4bfeeda314e89077a0b61fc2848d3b8852ace600)) by [@RobertCrupa](https://github.com/RobertCrupa), closes [#1188](https://github.com/apify/apify-mcp-server/issues/1188), [#1201](https://github.com/apify/apify-mcp-server/issues/1201)
- Drop fetch-actor-details hints from pricing notes ([#1544](https://github.com/apify/apify-mcp-server/pull/1544)) ([e11c479](https://github.com/apify/apify-mcp-server/commit/e11c47983faafeb9f56a0f3c6e51cbdf35b3ba50)) by [@jirispilka](https://github.com/jirispilka), closes [#1543](https://github.com/apify/apify-mcp-server/issues/1543)


## [0.25.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.25.2) (2026-12-22)

### 🚀 Features

- **evals:** Run on Haiku 5.5 at low effort, pr tier without instructions ([#2036](https://github.com/apify/apify-mcp-server/pull/2036)) ([424df4c](https://github.com/apify/apify-mcp-server/commit/424df4ce703b6adcc8398c6af3e3eb69dee02a14)) by [@jirispilka](https://github.com/jirispilka)
- Say when to use the docs tools in their descriptions ([#2041](https://github.com/apify/apify-mcp-server/pull/2041)) ([f33b18d](https://github.com/apify/apify-mcp-server/commit/f33b18d295cb6acca9687ea539f7599e49840648)) by [@jirispilka](https://github.com/jirispilka)
- Write the host&#x27;s request ID on stateless tool call log lines ([#2088](https://github.com/apify/apify-mcp-server/pull/2088)) ([0294335](https://github.com/apify/apify-mcp-server/commit/0294335f51e1f82d714adfbc174d63abad373b41)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- **deps:** Bump cross-spawn and vite to patched versions ([#2068](https://github.com/apify/apify-mcp-server/pull/2068)) ([984f497](https://github.com/apify/apify-mcp-server/commit/984f49701e52d1298c8925117fde60e4355815ce)) by [@MQ37](https://github.com/MQ37)
- Keep Actor MCP notifications scoped to the active call ([#2075](https://github.com/apify/apify-mcp-server/pull/2075)) ([0b5aded](https://github.com/apify/apify-mcp-server/commit/0b5adedde810834d468876cce3bd560da37bed26)) by [@jirispilka](https://github.com/jirispilka)
- Record cancelled tool calls as ABORTED ([#2021](https://github.com/apify/apify-mcp-server/pull/2021)) ([6dc685f](https://github.com/apify/apify-mcp-server/commit/6dc685f447934dfb215d5f25ddbd5be4ebfc8f07)) by [@jirispilka](https://github.com/jirispilka), closes [#2020](https://github.com/apify/apify-mcp-server/issues/2020)
- Remove anti-bot and proxy wording from served text ([#2058](https://github.com/apify/apify-mcp-server/pull/2058)) ([e6a0628](https://github.com/apify/apify-mcp-server/commit/e6a06285dae205f723dd6d7cf38e11afa733185e)) by [@RobertCrupa](https://github.com/RobertCrupa)


## [0.25.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.25.1) (2026-12-17)

### 🐛 Bug Fixes

- Fix get-actor-version hints for large files ([#2051](https://github.com/apify/apify-mcp-server/pull/2051)) ([b933b31](https://github.com/apify/apify-mcp-server/commit/b933b31bd7b9775f449ec5151fc131454e1daee0)) by [@ligockym](https://github.com/ligockym), closes [#1470](https://github.com/apify/apify-mcp-server/issues/1470)
- Keep the validation error text short ([#2061](https://github.com/apify/apify-mcp-server/pull/2061)) ([9aef690](https://github.com/apify/apify-mcp-server/commit/9aef690a60b555bcf679e4a4a20d15b68726f223)) by [@MQ37](https://github.com/MQ37)
- Cut a long apify-api-search query to 300 characters ([#2060](https://github.com/apify/apify-mcp-server/pull/2060)) ([9cc7288](https://github.com/apify/apify-mcp-server/commit/9cc72885e9356a24d40959c5774d2f1f68374ab7)) by [@MQ37](https://github.com/MQ37)


## [0.25.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.25.0) (2026-12-14)

### 🚀 Features

- [**breaking**] Rename report-problem to send-feedback ([#1963](https://github.com/apify/apify-mcp-server/pull/1963)) ([62ac234](https://github.com/apify/apify-mcp-server/commit/62ac2348ee33b05cc82aa7900011667bb83d0b34)) by [@patrikbraborec](https://github.com/patrikbraborec)
- **evals:** Run eval cases from a directory ([#1964](https://github.com/apify/apify-mcp-server/pull/1964)) ([e98ea8a](https://github.com/apify/apify-mcp-server/commit/e98ea8aa1d61bdc1c8d7242b09fdf0dbd9f0859a)) by [@jirispilka](https://github.com/jirispilka), closes [#1492](https://github.com/apify/apify-mcp-server/issues/1492)
- **evals:** Move eval cases into Git files ([#1972](https://github.com/apify/apify-mcp-server/pull/1972)) ([a58b52e](https://github.com/apify/apify-mcp-server/commit/a58b52e814abe320c538fc9579dba260ec6eec9b)) by [@jirispilka](https://github.com/jirispilka), closes [#1493](https://github.com/apify/apify-mcp-server/issues/1493)
- **evals:** Report blocking and tracked pass rates ([#1974](https://github.com/apify/apify-mcp-server/pull/1974)) ([028259f](https://github.com/apify/apify-mcp-server/commit/028259f7bfc5856a20b07cd47ed48b44c41b4912)) by [@jirispilka](https://github.com/jirispilka), closes [#1971](https://github.com/apify/apify-mcp-server/issues/1971)
- **evals:** Post the eval result as a PR comment ([#2032](https://github.com/apify/apify-mcp-server/pull/2032)) ([2b2f021](https://github.com/apify/apify-mcp-server/commit/2b2f021be42f776b3f58e9d167663928e4073198)) by [@jirispilka](https://github.com/jirispilka), closes [#2031](https://github.com/apify/apify-mcp-server/issues/2031)

### 🐛 Bug Fixes

- Keep Actor input-schema constraints for agents ([#2008](https://github.com/apify/apify-mcp-server/pull/2008)) ([2bf29a9](https://github.com/apify/apify-mcp-server/commit/2bf29a9267aac13aaf105136919febcb9fb48ffc)) by [@MQ37](https://github.com/MQ37), closes [#1266](https://github.com/apify/apify-mcp-server/issues/1266)
- Serve Actor input field names like tool names ([#2009](https://github.com/apify/apify-mcp-server/pull/2009)) ([61e8aee](https://github.com/apify/apify-mcp-server/commit/61e8aeeb556bd2e33359ae7cdfd687ed5951fcb5)) by [@MQ37](https://github.com/MQ37)
- Mask access tokens in error responses and Sentry events ([#2045](https://github.com/apify/apify-mcp-server/pull/2045)) ([9ea247f](https://github.com/apify/apify-mcp-server/commit/9ea247f37b2e8faa8050a15660346cc8b9f4ff2f)) by [@MQ37](https://github.com/MQ37)


## [0.24.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.24.0) (2026-12-10)

### 🚀 Features

- Accept runId in storage retrieval tools ([#1782](https://github.com/apify/apify-mcp-server/pull/1782)) ([e5d7c74](https://github.com/apify/apify-mcp-server/commit/e5d7c74f7d961be97d8a6ae0f58d3c79e41b4480)) by [@jirispilka](https://github.com/jirispilka), closes [#1250](https://github.com/apify/apify-mcp-server/issues/1250)
- Warn agents when the account nears its monthly usage limit ([#1958](https://github.com/apify/apify-mcp-server/pull/1958)) ([f7d0818](https://github.com/apify/apify-mcp-server/commit/f7d081887b51e882e5f6fcd190270fc9604eca93)) by [@Janjiran](https://github.com/Janjiran)

### 🐛 Bug Fixes

- Search the latest released Crawlee docs ([#1781](https://github.com/apify/apify-mcp-server/pull/1781)) ([ca7fe3a](https://github.com/apify/apify-mcp-server/commit/ca7fe3a3ff8b501108c93c6dcf08f80b9fa30266)) by [@jirispilka](https://github.com/jirispilka), closes [#786](https://github.com/apify/apify-mcp-server/issues/786)
- Stop caching private Actor definitions ([#2013](https://github.com/apify/apify-mcp-server/pull/2013)) ([d6b2de9](https://github.com/apify/apify-mcp-server/commit/d6b2de95be72a43ec25fe39e544ba2a358bd0357)) by [@jirispilka](https://github.com/jirispilka)
- Omit unrequested fields from structured Actor details ([#1779](https://github.com/apify/apify-mcp-server/pull/1779)) ([9d71a35](https://github.com/apify/apify-mcp-server/commit/9d71a359672b04b26940b882e2523dea93b20a70)) by [@jirispilka](https://github.com/jirispilka), closes [#1726](https://github.com/apify/apify-mcp-server/issues/1726)
- Return validation errors for plain tool calls ([#1927](https://github.com/apify/apify-mcp-server/pull/1927)) ([7df7b21](https://github.com/apify/apify-mcp-server/commit/7df7b21e5c320632ca3d358530c22eeb254f9df9)) by [@jirispilka](https://github.com/jirispilka), closes [#1829](https://github.com/apify/apify-mcp-server/issues/1829)
- Accept omitted tool arguments ([#2010](https://github.com/apify/apify-mcp-server/pull/2010)) ([06a5c74](https://github.com/apify/apify-mcp-server/commit/06a5c74bb77cf0581d27443e5785e86c19d8578e)) by [@jirispilka](https://github.com/jirispilka), closes [#1360](https://github.com/apify/apify-mcp-server/issues/1360)
- [**breaking**] Follow MCP task failure semantics ([#2011](https://github.com/apify/apify-mcp-server/pull/2011)) ([513d558](https://github.com/apify/apify-mcp-server/commit/513d558fbe044e02bc860803361a8ea9be2b54c8)) by [@jirispilka](https://github.com/jirispilka)


## [0.23.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.23.5) (2026-12-07)

### 🚀 Features

- Show run cost and Store price context in Actor details and search ([#1988](https://github.com/apify/apify-mcp-server/pull/1988)) ([bd94d3c](https://github.com/apify/apify-mcp-server/commit/bd94d3c1f103cccabc9a305c31bcfb37f66ea4e6)) by [@MQ37](https://github.com/MQ37)


## [0.23.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.23.4) (2026-12-07)

### 🚀 Features

- Return the run output object from run tools ([#1998](https://github.com/apify/apify-mcp-server/pull/1998)) ([60ee112](https://github.com/apify/apify-mcp-server/commit/60ee1120936855ec52dd7695e40aca782a6390c4)) by [@jirispilka](https://github.com/jirispilka), closes [#1997](https://github.com/apify/apify-mcp-server/issues/1997)
- Let eval items fake chosen Apify API answers ([#1977](https://github.com/apify/apify-mcp-server/pull/1977)) ([af5537a](https://github.com/apify/apify-mcp-server/commit/af5537a0662cb0e2e6bcf3d7e14f9c89f5268634)) by [@Janjiran](https://github.com/Janjiran)

### 🐛 Bug Fixes

- Let the platform pick the memory of direct Actor tool runs ([#1996](https://github.com/apify/apify-mcp-server/pull/1996)) ([a8464cc](https://github.com/apify/apify-mcp-server/commit/a8464ccc4622db719e200eeffd0122dbf8a09193)) by [@MQ37](https://github.com/MQ37), closes [#1989](https://github.com/apify/apify-mcp-server/issues/1989)
- Return a normal result for a missing key-value store record ([#1778](https://github.com/apify/apify-mcp-server/pull/1778)) ([bc6b427](https://github.com/apify/apify-mcp-server/commit/bc6b4273dc05f3c882945a4e58970a63e61b5a94)) by [@jirispilka](https://github.com/jirispilka), closes [#1764](https://github.com/apify/apify-mcp-server/issues/1764)


## [0.23.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.23.3) (2026-12-03)

### 🐛 Bug Fixes

- Serve the docs tools again with checked redirects ([#1990](https://github.com/apify/apify-mcp-server/pull/1990)) ([135cf35](https://github.com/apify/apify-mcp-server/commit/135cf35753eba9da7eef42079eec64589daf514c)) by [@MQ37](https://github.com/MQ37)
- Limit docs page size and fetch time ([#1992](https://github.com/apify/apify-mcp-server/pull/1992)) ([73b5ccf](https://github.com/apify/apify-mcp-server/commit/73b5ccf49a2474d4dee55f3a54b5183168882c6e)) by [@jirispilka](https://github.com/jirispilka)
- Stop caching docs pages and docs search results ([#1993](https://github.com/apify/apify-mcp-server/pull/1993)) ([a3ef615](https://github.com/apify/apify-mcp-server/commit/a3ef615bd4d5d6b27af355f40ea600e9a213da2a)) by [@MQ37](https://github.com/MQ37)


## [0.23.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.23.2) (2026-12-03)

### 🐛 Bug Fixes

- Stop serving the docs tools ([#1985](https://github.com/apify/apify-mcp-server/pull/1985)) ([4c3476d](https://github.com/apify/apify-mcp-server/commit/4c3476db2befdf17c11cbdfbc20b2ff8890edbff)) by [@jirispilka](https://github.com/jirispilka)


## [0.23.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.23.1) (2026-12-02)

### 🚀 Features

- Add call-actor-task tool ([#1865](https://github.com/apify/apify-mcp-server/pull/1865)) ([2faf8e3](https://github.com/apify/apify-mcp-server/commit/2faf8e3fa93c021252dbff1f8c58fe5dd761cebf)) by [@jirispilka](https://github.com/jirispilka), closes [#1860](https://github.com/apify/apify-mcp-server/issues/1860), [#1861](https://github.com/apify/apify-mcp-server/issues/1861)

### 🐛 Bug Fixes

- Pass usage-limit errors through without misleading hints ([#1955](https://github.com/apify/apify-mcp-server/pull/1955)) ([6f8ef97](https://github.com/apify/apify-mcp-server/commit/6f8ef971d63db7c56f4585de0acd1f4ba8b39bcc)) by [@Janjiran](https://github.com/Janjiran)
- Limit the bytes the dataset tools read per call ([#1930](https://github.com/apify/apify-mcp-server/pull/1930)) ([a85a26f](https://github.com/apify/apify-mcp-server/commit/a85a26f047cac3c78f4734ac0d6fa6fb4e1ade90)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Explain runs that fail on an old Python SDK ([#1969](https://github.com/apify/apify-mcp-server/pull/1969)) ([dbc6cef](https://github.com/apify/apify-mcp-server/commit/dbc6cefcca743f47e02191aa75c5dc6aa0563dac)) by [@vojtechj-apify](https://github.com/vojtechj-apify), closes [#1968](https://github.com/apify/apify-mcp-server/issues/1968)


## [0.23.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.23.0) (2026-11-24)

### 🚀 Features

- Add Claude and Cursor setup links, match claude ?client= tags ([#1789](https://github.com/apify/apify-mcp-server/pull/1789)) ([ce157ae](https://github.com/apify/apify-mcp-server/commit/ce157ae924fdccc067decb190a103e0059b5f8c8)) by [@jancurn](https://github.com/jancurn)
- [**breaking**] Use the dataset schema an Actor declares as its output schema ([#1934](https://github.com/apify/apify-mcp-server/pull/1934)) ([7cab0fa](https://github.com/apify/apify-mcp-server/commit/7cab0fa6e4bf415395ffc05b404d51419ff1c8a6)) by [@jirispilka](https://github.com/jirispilka), closes [#1401](https://github.com/apify/apify-mcp-server/issues/1401)

### 🐛 Bug Fixes

- Run the eval agent with MCP tools only ([#1939](https://github.com/apify/apify-mcp-server/pull/1939)) ([4a66955](https://github.com/apify/apify-mcp-server/commit/4a66955cd9538b09a535ffa2ec033b4c27548345)) by [@jirispilka](https://github.com/jirispilka), closes [#33163](https://github.com/apify/apify-mcp-server/issues/33163)
- Sanitize Actor names in telemetry and log output ([#1944](https://github.com/apify/apify-mcp-server/pull/1944)) ([3638c80](https://github.com/apify/apify-mcp-server/commit/3638c80f13444a18bea208dff2622592ffed7372)) by [@jirispilka](https://github.com/jirispilka), closes [#353](https://github.com/apify/apify-mcp-server/issues/353)


## [0.22.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.22.0) (2026-11-20)

### 🚀 Features

- [**breaking**] Remove agentic payment mode (Skyfire, x402) ([#1940](https://github.com/apify/apify-mcp-server/pull/1940)) ([574808d](https://github.com/apify/apify-mcp-server/commit/574808d9e873e2825142e81a9d7bbbc8562a6e20)) by [@RobertCrupa](https://github.com/RobertCrupa)

### 🐛 Bug Fixes

- Link missing-token messages to the Console create-token form ([#1916](https://github.com/apify/apify-mcp-server/pull/1916)) ([13f0549](https://github.com/apify/apify-mcp-server/commit/13f05497046fbf13c369c0d35fef4d847a394b89)) by [@protoss70](https://github.com/protoss70), closes [#181](https://github.com/apify/apify-mcp-server/issues/181)
- Skip the search for an oldText longer than the file ([#1937](https://github.com/apify/apify-mcp-server/pull/1937)) ([b0afc34](https://github.com/apify/apify-mcp-server/commit/b0afc344a33bd91612c2585b9e10ecdf585fe087)) by [@jirispilka](https://github.com/jirispilka)
- Use PNG icon from server.json instead of hardcoded favicon URL ([#1938](https://github.com/apify/apify-mcp-server/pull/1938)) ([27123db](https://github.com/apify/apify-mcp-server/commit/27123db2bdc4c6168e9b173177cbfe37566885c3)) by [@jancurn](https://github.com/jancurn)


## [0.21.12](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.12) (2026-11-17)

### 🐛 Bug Fixes

- Validate synchronously when an input schema sets $async ([#1917](https://github.com/apify/apify-mcp-server/pull/1917)) ([5bb5c0c](https://github.com/apify/apify-mcp-server/commit/5bb5c0cc3f6be7d3876454b25063b7cf24ff0853)) by [@vojtechj-apify](https://github.com/vojtechj-apify)
- Do not compile the output schemas of an Actor&#x27;s MCP tools ([#1919](https://github.com/apify/apify-mcp-server/pull/1919)) ([60e10ff](https://github.com/apify/apify-mcp-server/commit/60e10ff748230a8758c741c627142f6e30471ed2)) by [@vojtechj-apify](https://github.com/vojtechj-apify)
- Skip the uniqueItems check in local input validation ([#1918](https://github.com/apify/apify-mcp-server/pull/1918)) ([e04a25e](https://github.com/apify/apify-mcp-server/commit/e04a25e7ca2d32d182d2bbbe85da7567aef1494c)) by [@vojtechj-apify](https://github.com/vojtechj-apify)
- Skip local validation for costly Actor input schemas ([#1914](https://github.com/apify/apify-mcp-server/pull/1914)) ([2a7f0c5](https://github.com/apify/apify-mcp-server/commit/2a7f0c5a8f8f8f42dcb6714be8b60ab0035318b3)) by [@jirispilka](https://github.com/jirispilka)
- Show a UserInputError message as is, not wrapped again ([#1921](https://github.com/apify/apify-mcp-server/pull/1921)) ([34f8efa](https://github.com/apify/apify-mcp-server/commit/34f8efafa8ac2be5463b594136dbdc4eda641a6a)) by [@jirispilka](https://github.com/jirispilka)


## [0.21.11](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.11) (2026-11-16)

### 🐛 Bug Fixes

- Return a user error for a key-value record whose body does not match its Content-Type ([#1909](https://github.com/apify/apify-mcp-server/pull/1909)) ([756ce6e](https://github.com/apify/apify-mcp-server/commit/756ce6e5aefc554e2ed0eca2b675a471fd4d33a9)) by [@jirispilka](https://github.com/jirispilka), closes [#1907](https://github.com/apify/apify-mcp-server/issues/1907)
- Send Server Actor requests only to the platform domain ([#1886](https://github.com/apify/apify-mcp-server/pull/1886)) ([3e414ca](https://github.com/apify/apify-mcp-server/commit/3e414ca794edd669be9b306c7b9a33be87c1f6ea)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Keep the word &quot;error&quot; in tool input from raising a false alert ([#1911](https://github.com/apify/apify-mcp-server/pull/1911)) ([6a557c5](https://github.com/apify/apify-mcp-server/commit/6a557c5397495f9cb9c5d2c7846d1731ae796cd9)) by [@jirispilka](https://github.com/jirispilka), closes [#1908](https://github.com/apify/apify-mcp-server/issues/1908)


## [0.21.10](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.10) (2026-11-13)

### 🐛 Bug Fixes

- Log &quot;Invalid event ID format&quot; as a client fault ([#1906](https://github.com/apify/apify-mcp-server/pull/1906)) ([55e4966](https://github.com/apify/apify-mcp-server/commit/55e4966f66deb607b0a81ea64ce28ed0a54f5ae7)) by [@jirispilka](https://github.com/jirispilka), closes [#1904](https://github.com/apify/apify-mcp-server/issues/1904)
- Return a user error for an unknown Actor MCP tool name ([#1910](https://github.com/apify/apify-mcp-server/pull/1910)) ([789e505](https://github.com/apify/apify-mcp-server/commit/789e505d472b5266a7c7d4cec726bdaf8d6e3469)) by [@jirispilka](https://github.com/jirispilka)
- Keep invalid Actor names out of the logs ([#1902](https://github.com/apify/apify-mcp-server/pull/1902)) ([de21e49](https://github.com/apify/apify-mcp-server/commit/de21e4987f404ef336ab458e726db685b35078da)) by [@jirispilka](https://github.com/jirispilka)
- Cap search-apify-docs queries at 150 characters ([#1905](https://github.com/apify/apify-mcp-server/pull/1905)) ([33468bc](https://github.com/apify/apify-mcp-server/commit/33468bc00bcb194abd23a726db8e700b2cd3a8e0)) by [@jirispilka](https://github.com/jirispilka), closes [#1903](https://github.com/apify/apify-mcp-server/issues/1903)


## [0.21.9](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.9) (2026-11-13)

### 🚀 Features

- Forward host-provided headers on Apify API requests ([#1896](https://github.com/apify/apify-mcp-server/pull/1896)) ([f31e004](https://github.com/apify/apify-mcp-server/commit/f31e004c0b00805dc1cdcfe0290e5ee2f7cd1f22)) by [@mfori](https://github.com/mfori)

### 🐛 Bug Fixes

- Pin the redirect policy of Actor MCP connections ([#1895](https://github.com/apify/apify-mcp-server/pull/1895)) ([ad42c6f](https://github.com/apify/apify-mcp-server/commit/ad42c6fe006fd101c7fd3694d1b46f41adfea1b9)) by [@jirispilka](https://github.com/jirispilka), closes [#991](https://github.com/apify/apify-mcp-server/issues/991)
- Make @apify&#x2F;log a peer dependency ([#1900](https://github.com/apify/apify-mcp-server/pull/1900)) ([00c8544](https://github.com/apify/apify-mcp-server/commit/00c8544b40aa69ffd0ec7d322f042c606c129161)) by [@jirispilka](https://github.com/jirispilka)
- Don&#x27;t crash stdio on repeated flags or a broken server.json ([#1894](https://github.com/apify/apify-mcp-server/pull/1894)) ([53436b7](https://github.com/apify/apify-mcp-server/commit/53436b73b7e5a779c3940513c516b65323c2f66e)) by [@MQ37](https://github.com/MQ37)
- Keep Actor input out of the tool call logs ([#1866](https://github.com/apify/apify-mcp-server/pull/1866)) ([3029a59](https://github.com/apify/apify-mcp-server/commit/3029a59f0c0b4d349db3cc54d978902f0db6c38a)) by [@jirispilka](https://github.com/jirispilka)


## [0.21.8](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.8) (2026-11-13)

### 🐛 Bug Fixes

- Keep request details out of failure logs ([#1877](https://github.com/apify/apify-mcp-server/pull/1877)) ([0deb532](https://github.com/apify/apify-mcp-server/commit/0deb532cbb5839e119aff6fbb0c66ad6d84a1321)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Mark update-schedule and update-actor-task as destructive ([#1878](https://github.com/apify/apify-mcp-server/pull/1878)) ([e463b37](https://github.com/apify/apify-mcp-server/commit/e463b37bbe3c2994a5e68096e1496e2a23f97b7f)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Handle object property names as ordinary selectors and keys ([#1880](https://github.com/apify/apify-mcp-server/pull/1880)) ([d2285b5](https://github.com/apify/apify-mcp-server/commit/d2285b576843025837e2810470ac143316092b97)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Normalize IDs in linear time and limit ID and name length ([#1879](https://github.com/apify/apify-mcp-server/pull/1879)) ([47050f4](https://github.com/apify/apify-mcp-server/commit/47050f4dfc47cf49712b0c5c519af5c79476dce8)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Find string literals in a cut body and detect email in linear time ([#1883](https://github.com/apify/apify-mcp-server/pull/1883)) ([d7c307c](https://github.com/apify/apify-mcp-server/commit/d7c307c663ed6f062a3c526cf8e6a4e09187a62d)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Validate resource identifiers and request paths before API calls ([#1881](https://github.com/apify/apify-mcp-server/pull/1881)) ([0cb83af](https://github.com/apify/apify-mcp-server/commit/0cb83afe026cecd911ba47128ed43cd8829d3bfb)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Read a bounded tail of run and build logs ([#1882](https://github.com/apify/apify-mcp-server/pull/1882)) ([c1a9950](https://github.com/apify/apify-mcp-server/commit/c1a9950769ee502d305a0f8abfbd6da8af57752d)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Stop get-key-value-store-record from reading whole records ([#1870](https://github.com/apify/apify-mcp-server/pull/1870)) ([4709743](https://github.com/apify/apify-mcp-server/commit/4709743b294f2cb3a8e14872b5fb5956dba0b7d4)) by [@jirispilka](https://github.com/jirispilka), closes [#1814](https://github.com/apify/apify-mcp-server/issues/1814)
- Replace @apify&#x2F;datastructures with a Map-based LRU cache ([#1893](https://github.com/apify/apify-mcp-server/pull/1893)) ([afcaad8](https://github.com/apify/apify-mcp-server/commit/afcaad89db32d5f64b9a17b014cf82c364e0e0b9)) by [@MQ37](https://github.com/MQ37)


## [0.21.7](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.7) (2026-11-12)

### 🐛 Bug Fixes

- Hash the MCP session ID in telemetry and Store search tracking ([#1876](https://github.com/apify/apify-mcp-server/pull/1876)) ([6d7243b](https://github.com/apify/apify-mcp-server/commit/6d7243b27413f9eab91c94faea3bb36010de6a10)) by [@vojtechj-apify](https://github.com/vojtechj-apify)


## [0.21.6](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.6) (2026-11-12)


## [0.21.6](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.6) (2026-11-11)

### 🚀 Features

- Identify MCP server Actors in Actor details ([#1804](https://github.com/apify/apify-mcp-server/pull/1804)) ([808e78b](https://github.com/apify/apify-mcp-server/commit/808e78b6bdfa462bae10767eaefaeb3f07ad66ff)) by [@jirispilka](https://github.com/jirispilka), closes [#1799](https://github.com/apify/apify-mcp-server/issues/1799)

### 🐛 Bug Fixes

- Strip slash padding from Actor names ([#1803](https://github.com/apify/apify-mcp-server/pull/1803)) ([74cab9b](https://github.com/apify/apify-mcp-server/commit/74cab9b2f50b3ecc8115e91b974eae420c5f2fb8)) by [@jirispilka](https://github.com/jirispilka), closes [#1798](https://github.com/apify/apify-mcp-server/issues/1798)
- Explain invalid Zod tool arguments ([#1805](https://github.com/apify/apify-mcp-server/pull/1805)) ([3b6324a](https://github.com/apify/apify-mcp-server/commit/3b6324ac9a75d67f7156e8035095593d864c1b02)) by [@jirispilka](https://github.com/jirispilka), closes [#1800](https://github.com/apify/apify-mcp-server/issues/1800)
- Recognize Actor memory and concurrent-run limit errors ([#1776](https://github.com/apify/apify-mcp-server/pull/1776)) ([42980c5](https://github.com/apify/apify-mcp-server/commit/42980c5ca9a0c1a702878f55bd1d1a510476b05c)) by [@jirispilka](https://github.com/jirispilka), closes [#1592](https://github.com/apify/apify-mcp-server/issues/1592)
- Refuse a doubled or escaped &#x2F;v2 prefix in the API blocklist ([#1751](https://github.com/apify/apify-mcp-server/pull/1751)) ([15904da](https://github.com/apify/apify-mcp-server/commit/15904da9f24a03d8fc459ea134c4965c00fc4f4f)) by [@jirispilka](https://github.com/jirispilka), closes [#1604](https://github.com/apify/apify-mcp-server/issues/1604)
- Skip the Actor cache for caller-relative names ([#1871](https://github.com/apify/apify-mcp-server/pull/1871)) ([eeec027](https://github.com/apify/apify-mcp-server/commit/eeec027dba76a92797a3b2d41bd8c3cbaa532ee3)) by [@jirispilka](https://github.com/jirispilka)


## [0.21.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.5) (2026-11-10)

### 🐛 Bug Fixes

- List only working dataset field selections ([#1665](https://github.com/apify/apify-mcp-server/pull/1665)) ([df8e37e](https://github.com/apify/apify-mcp-server/commit/df8e37eefae5d881e97263e8cf97fffcc181aa4f)) by [@jirispilka](https://github.com/jirispilka), closes [#1305](https://github.com/apify/apify-mcp-server/issues/1305), [#1656](https://github.com/apify/apify-mcp-server/issues/1656)
- Explain empty and past-the-end dataset pages ([#1806](https://github.com/apify/apify-mcp-server/pull/1806)) ([446afce](https://github.com/apify/apify-mcp-server/commit/446afceda99c83f5801fee8011bc71960653b419)) by [@jirispilka](https://github.com/jirispilka), closes [#1801](https://github.com/apify/apify-mcp-server/issues/1801)
- Give the body array schema items for VS Code Copilot ([#1847](https://github.com/apify/apify-mcp-server/pull/1847)) ([3fea68c](https://github.com/apify/apify-mcp-server/commit/3fea68c909b2c37d686c6c645a191e0e9d0f2c36)) by [@jirispilka](https://github.com/jirispilka), closes [#1846](https://github.com/apify/apify-mcp-server/issues/1846)
- Log failures the stateless Node adapter answers itself ([#1758](https://github.com/apify/apify-mcp-server/pull/1758)) ([8e3ead2](https://github.com/apify/apify-mcp-server/commit/8e3ead201a33008b16400db3bde7bf1c3d3d3220)) by [@jirispilka](https://github.com/jirispilka), closes [#1247](https://github.com/apify/apify-mcp-server/issues/1247)


## [0.21.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.4) (2026-11-06)

### 🐛 Bug Fixes

- Serve the removed apify--rag-web-browser in default sessions ([#1844](https://github.com/apify/apify-mcp-server/pull/1844)) ([c3a93a6](https://github.com/apify/apify-mcp-server/commit/c3a93a62ed6b474060f0246fed589cc2f8ec3d17)) by [@jirispilka](https://github.com/jirispilka)


## [0.21.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.3) (2026-11-06)

### 🐛 Bug Fixes

- Add icon, title and website to server.json ([#1835](https://github.com/apify/apify-mcp-server/pull/1835)) ([21f6c12](https://github.com/apify/apify-mcp-server/commit/21f6c1247b61e0acce5a9916857cd3061d922d82)) by [@jancurn](https://github.com/jancurn)
- Accept pre-0.21 input for web-fetch and rag-web-browser ([#1841](https://github.com/apify/apify-mcp-server/pull/1841)) ([97d54db](https://github.com/apify/apify-mcp-server/commit/97d54db1f347de2b3eed79c3739bbf13c9c2671f)) by [@jirispilka](https://github.com/jirispilka), closes [#346](https://github.com/apify/apify-mcp-server/issues/346)


## [0.21.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.2) (2026-11-05)

### 🚀 Features

- Log argument key names of rejected tool calls ([#1840](https://github.com/apify/apify-mcp-server/pull/1840)) ([d343cf2](https://github.com/apify/apify-mcp-server/commit/d343cf2e803456c514a412945a4c43c97d5b3275)) by [@jirispilka](https://github.com/jirispilka), closes [#1815](https://github.com/apify/apify-mcp-server/issues/1815)


## [0.21.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.1) (2026-11-05)

### 🐛 Bug Fixes

- Help clients with a pre-0.21 tool list recover ([#1838](https://github.com/apify/apify-mcp-server/pull/1838)) ([5760efb](https://github.com/apify/apify-mcp-server/commit/5760efb1319c955d5311091e5fba198d695b66ef)) by [@jirispilka](https://github.com/jirispilka), closes [#1815](https://github.com/apify/apify-mcp-server/issues/1815), [#1836](https://github.com/apify/apify-mcp-server/issues/1836)


## [0.21.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.21.0) (2026-11-05)

### 🚀 Features

- Enable send-server-actor-request by default ([#1745](https://github.com/apify/apify-mcp-server/pull/1745)) ([3a2c855](https://github.com/apify/apify-mcp-server/commit/3a2c855b2362ba73fbde64cd523e1a98d83fd883)) by [@RobertCrupa](https://github.com/RobertCrupa), closes [#1702](https://github.com/apify/apify-mcp-server/issues/1702)
- [**breaking**] Serve a selected Server Actor through its server interface ([#1747](https://github.com/apify/apify-mcp-server/pull/1747)) ([b1bef99](https://github.com/apify/apify-mcp-server/commit/b1bef99b281ef367493d6bd73306697c9f6d1318)) by [@RobertCrupa](https://github.com/RobertCrupa), closes [#1689](https://github.com/apify/apify-mcp-server/issues/1689)
- [**breaking**] Serve the default web-fetch tool through its server interface ([#1810](https://github.com/apify/apify-mcp-server/pull/1810)) ([496a385](https://github.com/apify/apify-mcp-server/commit/496a385ca011a0c5fd8d0b3add9318aa65d8d312)) by [@jirispilka](https://github.com/jirispilka), closes [#1647](https://github.com/apify/apify-mcp-server/issues/1647), [#1808](https://github.com/apify/apify-mcp-server/issues/1808)
- [**breaking**] Make apify&#x2F;web-search a default tool via its server interface ([#1820](https://github.com/apify/apify-mcp-server/pull/1820)) ([db7cf71](https://github.com/apify/apify-mcp-server/commit/db7cf715d92a637a5a968012642b6d9eff8ac2e7)) by [@jirispilka](https://github.com/jirispilka), closes [#1653](https://github.com/apify/apify-mcp-server/issues/1653), [#1725](https://github.com/apify/apify-mcp-server/issues/1725), [#1809](https://github.com/apify/apify-mcp-server/issues/1809)

### 🐛 Bug Fixes

- Keep the keywords next to a $ref when dereferencing ([#1783](https://github.com/apify/apify-mcp-server/pull/1783)) ([174ecf8](https://github.com/apify/apify-mcp-server/commit/174ecf8cc96d1c4f0f9b10e6a91ec9f5eb22905d)) by [@jirispilka](https://github.com/jirispilka)
- Reject Actor names that normalize to empty ([#1802](https://github.com/apify/apify-mcp-server/pull/1802)) ([2337062](https://github.com/apify/apify-mcp-server/commit/233706221b9ea163c43fc5ac5d27edb3f2312e45)) by [@jirispilka](https://github.com/jirispilka), closes [#1797](https://github.com/apify/apify-mcp-server/issues/1797)
- Describe platform charges for free-priced Actors ([#1807](https://github.com/apify/apify-mcp-server/pull/1807)) ([c86c99f](https://github.com/apify/apify-mcp-server/commit/c86c99f9df799398845c87d2917d30d33ff8b15c)) by [@jirispilka](https://github.com/jirispilka), closes [#1794](https://github.com/apify/apify-mcp-server/issues/1794)
- Rewrite apify--web-fetch and apify--web-search tool text ([#1823](https://github.com/apify/apify-mcp-server/pull/1823)) ([1ba9c37](https://github.com/apify/apify-mcp-server/commit/1ba9c37a131765a614fa0f8450c463f2186e8c09)) by [@jirispilka](https://github.com/jirispilka), closes [#1815](https://github.com/apify/apify-mcp-server/issues/1815), [#1822](https://github.com/apify/apify-mcp-server/issues/1822)
- Reject null query values and send arrays comma-separated ([#1750](https://github.com/apify/apify-mcp-server/pull/1750)) ([46000a7](https://github.com/apify/apify-mcp-server/commit/46000a70fd7c6bcc00270ca995ceb856914ac276)) by [@jirispilka](https://github.com/jirispilka), closes [#1716](https://github.com/apify/apify-mcp-server/issues/1716)

### ⚡ Performance

- Share each Actor tool&#x27;s built input schema across sessions ([#1787](https://github.com/apify/apify-mcp-server/pull/1787)) ([126ce60](https://github.com/apify/apify-mcp-server/commit/126ce606a852291e71d4a298570935e14ed2aa8b)) by [@jirispilka](https://github.com/jirispilka)


## [0.20.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.20.1) (2026-11-03)

### 🚀 Features

- Return rendered operations from fetch-actor-details ([#1737](https://github.com/apify/apify-mcp-server/pull/1737)) ([718f02f](https://github.com/apify/apify-mcp-server/commit/718f02ffbc774a195c2cb607a73334f78d996eac)) by [@RobertCrupa](https://github.com/RobertCrupa), closes [#1620](https://github.com/apify/apify-mcp-server/issues/1620), [#1736](https://github.com/apify/apify-mcp-server/issues/1736)
- Structure the server interface of fetch-actor-details ([#1784](https://github.com/apify/apify-mcp-server/pull/1784)) ([e126a7f](https://github.com/apify/apify-mcp-server/commit/e126a7f711e8c6511405abece58c84933ac6d69d)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Give fetch-actor-details-widget its own status text ([#1755](https://github.com/apify/apify-mcp-server/pull/1755)) ([ac7af70](https://github.com/apify/apify-mcp-server/commit/ac7af70e2fd7ca8184cd20ec9d1758e8e4f65133)) by [@jirispilka](https://github.com/jirispilka), closes [#1729](https://github.com/apify/apify-mcp-server/issues/1729)
- Give get-actor-run-widget its own status text ([#1756](https://github.com/apify/apify-mcp-server/pull/1756)) ([2af064a](https://github.com/apify/apify-mcp-server/commit/2af064a775ee8be5a6e6f22e7968d923e2ddd889)) by [@jirispilka](https://github.com/jirispilka), closes [#1742](https://github.com/apify/apify-mcp-server/issues/1742)
- Tell a cancel race from a store failure in task status messages ([#1757](https://github.com/apify/apify-mcp-server/pull/1757)) ([30df90b](https://github.com/apify/apify-mcp-server/commit/30df90b911ff9c0176086daa7f8af7a6c5184639)) by [@jirispilka](https://github.com/jirispilka), closes [#645](https://github.com/apify/apify-mcp-server/issues/645)
- Decide the tip caveat from the tip&#x27;s recommended Actor ([#1753](https://github.com/apify/apify-mcp-server/pull/1753)) ([cae776e](https://github.com/apify/apify-mcp-server/commit/cae776ede7c92aa4bf860dfce0079eb6aac9fd1f)) by [@jirispilka](https://github.com/jirispilka), closes [#1741](https://github.com/apify/apify-mcp-server/issues/1741)
- Share one keep-alive agent across Apify clients ([#1785](https://github.com/apify/apify-mcp-server/pull/1785)) ([1676473](https://github.com/apify/apify-mcp-server/commit/167647311ffdb40a92c7f3da44555354a67a5694)) by [@jirispilka](https://github.com/jirispilka)
- Log the Actor full name as actor_name for proxied MCP tools ([#1722](https://github.com/apify/apify-mcp-server/pull/1722)) ([3c17c83](https://github.com/apify/apify-mcp-server/commit/3c17c8368efbcef7f7c3b5a6d918928758a08e20)) by [@jirispilka](https://github.com/jirispilka), closes [#1622](https://github.com/apify/apify-mcp-server/issues/1622)
- Fail reading an unknown or broken ui:&#x2F;&#x2F; widget resource ([#1754](https://github.com/apify/apify-mcp-server/pull/1754)) ([1d9b95c](https://github.com/apify/apify-mcp-server/commit/1d9b95cff1eaac266caf3434690f9591c413e18e)) by [@jirispilka](https://github.com/jirispilka), closes [#1730](https://github.com/apify/apify-mcp-server/issues/1730)


## [0.20.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.20.0) (2026-10-29)

### 🚀 Features

- [**breaking**] Split MCP calls out of call-actor ([#1685](https://github.com/apify/apify-mcp-server/pull/1685)) ([910c297](https://github.com/apify/apify-mcp-server/commit/910c297173dcf05443e643b91041db78696de8ba)) by [@jirispilka](https://github.com/jirispilka), closes [#1620](https://github.com/apify/apify-mcp-server/issues/1620), [#1624](https://github.com/apify/apify-mcp-server/issues/1624)
- [**breaking**] Add fetch-actor-mcp-tool-list ([#1686](https://github.com/apify/apify-mcp-server/pull/1686)) ([691acaa](https://github.com/apify/apify-mcp-server/commit/691acaafd9855d87cdd2e2dccb1c4bd4e4c4a06e)) by [@jirispilka](https://github.com/jirispilka), closes [#1620](https://github.com/apify/apify-mcp-server/issues/1620), [#1644](https://github.com/apify/apify-mcp-server/issues/1644)

### 🐛 Bug Fixes

- Log SSE replay stream conflict as a client fault ([#1723](https://github.com/apify/apify-mcp-server/pull/1723)) ([7d1dfe9](https://github.com/apify/apify-mcp-server/commit/7d1dfe98e8d58ae52856b8f53f8ccb3aef2e27fc)) by [@jirispilka](https://github.com/jirispilka)
- Reject prototype names as payment provider ids ([#1718](https://github.com/apify/apify-mcp-server/pull/1718)) ([60d3d15](https://github.com/apify/apify-mcp-server/commit/60d3d1542f6a0f99db1cf3cb16fde185416ada41)) by [@jirispilka](https://github.com/jirispilka)
- Count call-actor-widget and apify-api-write in canRunActor ([#1752](https://github.com/apify/apify-mcp-server/pull/1752)) ([6f81932](https://github.com/apify/apify-mcp-server/commit/6f819329a1743483637b297b30dd1a880bf2c4d1)) by [@jirispilka](https://github.com/jirispilka), closes [#1530](https://github.com/apify/apify-mcp-server/issues/1530)
- Resolve a bare storage name in dataset and key-value store tools ([#1661](https://github.com/apify/apify-mcp-server/pull/1661)) ([6f4e6a9](https://github.com/apify/apify-mcp-server/commit/6f4e6a948fd561f0999c40bcbff00bded4626618)) by [@vojtechj-apify](https://github.com/vojtechj-apify), closes [#1628](https://github.com/apify/apify-mcp-server/issues/1628)
- Route 2025-era requests over 4 MiB to the stateful path ([#1744](https://github.com/apify/apify-mcp-server/pull/1744)) ([41c896e](https://github.com/apify/apify-mcp-server/commit/41c896e58fb0fafc8d2bc604d07bb0041890c1fc)) by [@RobertCrupa](https://github.com/RobertCrupa), closes [#1743](https://github.com/apify/apify-mcp-server/issues/1743)


## [0.19.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.19.5) (2026-10-27)

### 🚀 Features

- Let search-actors take a use case, except for Claude clients ([#1715](https://github.com/apify/apify-mcp-server/pull/1715)) ([464b957](https://github.com/apify/apify-mcp-server/commit/464b957b4e017011dc056b8f18e5da894d45a8a1)) by [@MQ37](https://github.com/MQ37), closes [#272](https://github.com/apify/apify-mcp-server/issues/272)


## [0.19.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.19.4) (2026-10-27)

### 🚀 Features

- Serve apify&#x2F;web-search as a run-based Actor tool ([#1654](https://github.com/apify/apify-mcp-server/pull/1654)) ([09fab11](https://github.com/apify/apify-mcp-server/commit/09fab118b124e6ca5ec21b5cd14cce5e685051be)) by [@jirispilka](https://github.com/jirispilka), closes [#1619](https://github.com/apify/apify-mcp-server/issues/1619), [#1651](https://github.com/apify/apify-mcp-server/issues/1651)
- Send trace id and use case with Apify Store searches ([#1650](https://github.com/apify/apify-mcp-server/pull/1650)) ([826e128](https://github.com/apify/apify-mcp-server/commit/826e128e5506760cb9d22f254dec7cddfceb1486)) by [@MQ37](https://github.com/MQ37), closes [#1362](https://github.com/apify/apify-mcp-server/issues/1362), [#272](https://github.com/apify/apify-mcp-server/issues/272), [#1553](https://github.com/apify/apify-mcp-server/issues/1553)
- Resolve server-interface fields from the server-interface build ([#1677](https://github.com/apify/apify-mcp-server/pull/1677)) ([6d69185](https://github.com/apify/apify-mcp-server/commit/6d691858b3b450762335fb651f0212b62eb660e3)) by [@jirispilka](https://github.com/jirispilka), closes [#1620](https://github.com/apify/apify-mcp-server/issues/1620), [#1642](https://github.com/apify/apify-mcp-server/issues/1642)
- Add send-server-actor-request ([#1681](https://github.com/apify/apify-mcp-server/pull/1681)) ([935cfb0](https://github.com/apify/apify-mcp-server/commit/935cfb07082412474cc6164915474fe95b334318)) by [@jirispilka](https://github.com/jirispilka), closes [#1620](https://github.com/apify/apify-mcp-server/issues/1620), [#1623](https://github.com/apify/apify-mcp-server/issues/1623)
- Add a server-interface section to fetch-actor-details ([#1682](https://github.com/apify/apify-mcp-server/pull/1682)) ([19489b4](https://github.com/apify/apify-mcp-server/commit/19489b4c15cc3a35c3f79c1dcbe018deb0b276d5)) by [@jirispilka](https://github.com/jirispilka), closes [#1620](https://github.com/apify/apify-mcp-server/issues/1620), [#1645](https://github.com/apify/apify-mcp-server/issues/1645)
- List documented operations on a rejected Actor Server request ([#1696](https://github.com/apify/apify-mcp-server/pull/1696)) ([88adc14](https://github.com/apify/apify-mcp-server/commit/88adc144c6019cd412ba7ef3119582ccea0d5a09)) by [@jirispilka](https://github.com/jirispilka), closes [#1620](https://github.com/apify/apify-mcp-server/issues/1620)
- Serve send-server-actor-request only when requested ([#1703](https://github.com/apify/apify-mcp-server/pull/1703)) ([753391a](https://github.com/apify/apify-mcp-server/commit/753391a59c93174b3dc80aa532c75b6d637350bf)) by [@jirispilka](https://github.com/jirispilka), closes [#1620](https://github.com/apify/apify-mcp-server/issues/1620)

### 🐛 Bug Fixes

- Close feature gaps after the Store search backend switch ([#1713](https://github.com/apify/apify-mcp-server/pull/1713)) ([790724d](https://github.com/apify/apify-mcp-server/commit/790724de58cb3a06ff784b900b49b5b3704d4473)) by [@jirispilka](https://github.com/jirispilka), closes [#1673](https://github.com/apify/apify-mcp-server/issues/1673)


## [0.19.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.19.3) (2026-10-21)


## [0.19.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.19.2) (2026-10-21)


## [0.19.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.19.2) (2026-10-21)

### 🚀 Features

- Search the Store with the new backend ([#1662](https://github.com/apify/apify-mcp-server/pull/1662)) ([b326ace](https://github.com/apify/apify-mcp-server/commit/b326acecb714ee94eb96e311c5a4d61194e99e9d)) by [@jmikitova](https://github.com/jmikitova)


## [0.19.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.19.1) (2026-10-20)

### 🚀 Features

- Let the Actor store provide proxied Actor picture URLs ([#1467](https://github.com/apify/apify-mcp-server/pull/1467)) ([647b9b0](https://github.com/apify/apify-mcp-server/commit/647b9b09ba4d726ab8894462426e464322afa63e)) by [@MQ37](https://github.com/MQ37), closes [#804](https://github.com/apify/apify-mcp-server/issues/804)
- Move apify-api-write into the api category ([#1657](https://github.com/apify/apify-mcp-server/pull/1657)) ([5e83c47](https://github.com/apify/apify-mcp-server/commit/5e83c47fc63554eb2126c15638231ff05a02ef3b)) by [@DaveHanns](https://github.com/DaveHanns)


## [0.19.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.19.0) (2026-10-19)

### 🚀 Features

- [**breaking**] Add create-actor and update-actor-version tools ([#1453](https://github.com/apify/apify-mcp-server/pull/1453)) ([e94ea8a](https://github.com/apify/apify-mcp-server/commit/e94ea8a3cbc25b5682bb6a44ccf190df097c6cf7)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1463](https://github.com/apify/apify-mcp-server/issues/1463)
- Add create-actor-version and delete-actor-version tools ([#1454](https://github.com/apify/apify-mcp-server/pull/1454)) ([53dc34d](https://github.com/apify/apify-mcp-server/commit/53dc34dbec69d41d889b89270858e998d4630960)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1475](https://github.com/apify/apify-mcp-server/issues/1475)


## [0.18.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.18.4) (2026-10-16)

### 🚀 Features

- Tell Claude users to add their own server as a custom connector ([#1595](https://github.com/apify/apify-mcp-server/pull/1595)) ([fea9a33](https://github.com/apify/apify-mcp-server/commit/fea9a333b36e14053cf42552bc3d6441293ac8d5)) by [@jirispilka](https://github.com/jirispilka), closes [#1599](https://github.com/apify/apify-mcp-server/issues/1599)

### 🐛 Bug Fixes

- Describe Apify Store neutrally instead of judging requests ([#1602](https://github.com/apify/apify-mcp-server/pull/1602)) ([21f2c4c](https://github.com/apify/apify-mcp-server/commit/21f2c4ca8df035f455594ed8ce223b0bc82edd52)) by [@jirispilka](https://github.com/jirispilka), closes [#1598](https://github.com/apify/apify-mcp-server/issues/1598)
- Describe an empty search page without saying the results ended ([#1600](https://github.com/apify/apify-mcp-server/pull/1600)) ([1cbde22](https://github.com/apify/apify-mcp-server/commit/1cbde2233218b09ad050f7e88000ee935f056852)) by [@jirispilka](https://github.com/jirispilka), closes [#1593](https://github.com/apify/apify-mcp-server/issues/1593)
- Refuse in resources&#x2F;read what the API tools refuse ([#1525](https://github.com/apify/apify-mcp-server/pull/1525)) ([9a406b2](https://github.com/apify/apify-mcp-server/commit/9a406b271348b56a57e4003d37233be85cb502fb)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1524](https://github.com/apify/apify-mcp-server/issues/1524)
- Offer report-problem without ordering a call, including friction ([#1601](https://github.com/apify/apify-mcp-server/pull/1601)) ([63fc975](https://github.com/apify/apify-mcp-server/commit/63fc975b3eca9f77e8d215a78759a475cc4d3fbe)) by [@jirispilka](https://github.com/jirispilka), closes [#1597](https://github.com/apify/apify-mcp-server/issues/1597)
- Remove optional vitest peer dependency ([#1613](https://github.com/apify/apify-mcp-server/pull/1613)) ([ad0673e](https://github.com/apify/apify-mcp-server/commit/ad0673e414998f03ef863f9cc695e1e3e0aa5b19)) by [@jirispilka](https://github.com/jirispilka)
- Accept request bodies up to 9 MB in the dev server ([#1611](https://github.com/apify/apify-mcp-server/pull/1611)) ([b06cc11](https://github.com/apify/apify-mcp-server/commit/b06cc116747a284b1fa4622b6c4dbdbd6508c927)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1610](https://github.com/apify/apify-mcp-server/issues/1610)


## [0.18.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.18.3) (2026-10-15)

### 🐛 Bug Fixes

- Drop the generic input hint from tool errors with an HTTP status ([#1565](https://github.com/apify/apify-mcp-server/pull/1565)) ([97c5965](https://github.com/apify/apify-mcp-server/commit/97c5965dca5f4afe69e7a9f399a907045dc73f45)) by [@jirispilka](https://github.com/jirispilka), closes [#1561](https://github.com/apify/apify-mcp-server/issues/1561)
- Redact the proxy password in API resource and tool responses ([#1563](https://github.com/apify/apify-mcp-server/pull/1563)) ([ea02139](https://github.com/apify/apify-mcp-server/commit/ea021391b1d7aec8c93eb8dc532f63e5179eed63)) by [@jirispilka](https://github.com/jirispilka), closes [#334](https://github.com/apify/apify-mcp-server/issues/334)
- Keep Actor run retries conditional on user intent ([#1564](https://github.com/apify/apify-mcp-server/pull/1564)) ([3aee515](https://github.com/apify/apify-mcp-server/commit/3aee5152238e5b4db76f0de621af31310795b197)) by [@jirispilka](https://github.com/jirispilka), closes [#255](https://github.com/apify/apify-mcp-server/issues/255), [#1559](https://github.com/apify/apify-mcp-server/issues/1559)
- Make tool schemas portable across MCP clients ([#1548](https://github.com/apify/apify-mcp-server/pull/1548)) ([37541af](https://github.com/apify/apify-mcp-server/commit/37541af564817717308977182ee6542b48f884d7)) by [@jirispilka](https://github.com/jirispilka), closes [#1545](https://github.com/apify/apify-mcp-server/issues/1545), [#1546](https://github.com/apify/apify-mcp-server/issues/1546)
- State facts instead of asking for a retry in served hints ([#1578](https://github.com/apify/apify-mcp-server/pull/1578)) ([62f30e6](https://github.com/apify/apify-mcp-server/commit/62f30e60ce2bf11ed838f50349c2cc841423aa6f)) by [@jirispilka](https://github.com/jirispilka), closes [#1558](https://github.com/apify/apify-mcp-server/issues/1558)
- Serve task and schedule instructions only with their tools ([#1579](https://github.com/apify/apify-mcp-server/pull/1579)) ([698fc44](https://github.com/apify/apify-mcp-server/commit/698fc44f89c9d770e5d27c3678e718b0f0a0c4e2)) by [@jirispilka](https://github.com/jirispilka), closes [#1576](https://github.com/apify/apify-mcp-server/issues/1576)
- Reject limit below 1 on the run, dataset and store list tools ([#1582](https://github.com/apify/apify-mcp-server/pull/1582)) ([5eebfec](https://github.com/apify/apify-mcp-server/commit/5eebfec0399954d9f133a4c70228b8d31a3ec011)) by [@jirispilka](https://github.com/jirispilka), closes [#1479](https://github.com/apify/apify-mcp-server/issues/1479)
- Report an empty search-actors page past the last result as such ([#1568](https://github.com/apify/apify-mcp-server/pull/1568)) ([6456db7](https://github.com/apify/apify-mcp-server/commit/6456db768a9202af95b437e6825a33e2d7449423)) by [@jirispilka](https://github.com/jirispilka), closes [#1276](https://github.com/apify/apify-mcp-server/issues/1276)
- State the named-only filter and unnamed retention in storage lists ([#1567](https://github.com/apify/apify-mcp-server/pull/1567)) ([05b7586](https://github.com/apify/apify-mcp-server/commit/05b758644ccad99b76d120f48fb5508aa024f06d)) by [@jirispilka](https://github.com/jirispilka), closes [#335](https://github.com/apify/apify-mcp-server/issues/335)
- Say that nothing was aborted when aborting a finished run ([#1566](https://github.com/apify/apify-mcp-server/pull/1566)) ([92600d5](https://github.com/apify/apify-mcp-server/commit/92600d5118f3c2653ad7042d97580b447bfbf33d)) by [@jirispilka](https://github.com/jirispilka), closes [#1560](https://github.com/apify/apify-mcp-server/issues/1560)
- Apply direct Actor input contracts consistently ([#1585](https://github.com/apify/apify-mcp-server/pull/1585)) ([1f421e1](https://github.com/apify/apify-mcp-server/commit/1f421e1b0900cd08a0b476c8a9caafeff08b8a87)) by [@jirispilka](https://github.com/jirispilka), closes [#1574](https://github.com/apify/apify-mcp-server/issues/1574), [#1575](https://github.com/apify/apify-mcp-server/issues/1575)
- Advertise the public API origin to clients ([#1552](https://github.com/apify/apify-mcp-server/pull/1552)) ([eded3e4](https://github.com/apify/apify-mcp-server/commit/eded3e44bcb8be5b0498f168d922e9eab2cccb2a)) by [@jirispilka](https://github.com/jirispilka), closes [#1176](https://github.com/apify/apify-mcp-server/issues/1176), [#700](https://github.com/apify/apify-mcp-server/issues/700)


## [0.18.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.18.2) (2026-10-14)


## [0.18.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.18.1) (2026-10-14)

### 🚀 Features

- State the run limitation when no tool can start an Actor run ([#1533](https://github.com/apify/apify-mcp-server/pull/1533)) ([282807e](https://github.com/apify/apify-mcp-server/commit/282807e628a9362168342581be7a0872a818b3a9)) by [@jirispilka](https://github.com/jirispilka), closes [#1527](https://github.com/apify/apify-mcp-server/issues/1527)
- Reword run-implying text in sessions without an Actor runner ([#1542](https://github.com/apify/apify-mcp-server/pull/1542)) ([2326baf](https://github.com/apify/apify-mcp-server/commit/2326bafdeea0ab04d91af673638b3f018e7d686b)) by [@jirispilka](https://github.com/jirispilka), closes [#1532](https://github.com/apify/apify-mcp-server/issues/1532)

### 🐛 Bug Fixes

- **evals:** Fail an item when its MCP server is not connected at init ([#1519](https://github.com/apify/apify-mcp-server/pull/1519)) ([5001237](https://github.com/apify/apify-mcp-server/commit/5001237e56cd91634d7cb4f9673cabde334a09ea)) by [@jirispilka](https://github.com/jirispilka), closes [#1510](https://github.com/apify/apify-mcp-server/issues/1510)
- Drop removed actors-mcp-server Actor from tool descriptions ([#1550](https://github.com/apify/apify-mcp-server/pull/1550)) ([03cf392](https://github.com/apify/apify-mcp-server/commit/03cf392ea8241cb3b3da4c914f542af51116e3d8)) by [@jirispilka](https://github.com/jirispilka), closes [#1549](https://github.com/apify/apify-mcp-server/issues/1549)
- **evals:** Sweep eval tasks by age or run id instead of by prefix ([#1522](https://github.com/apify/apify-mcp-server/pull/1522)) ([4f3e318](https://github.com/apify/apify-mcp-server/commit/4f3e318d9a1d38a142b7bb52eb7c065250b6dea2)) by [@jirispilka](https://github.com/jirispilka), closes [#1424](https://github.com/apify/apify-mcp-server/issues/1424)
- Align search-actors keyword guidance with the keywords parameter ([#1541](https://github.com/apify/apify-mcp-server/pull/1541)) ([dfead2b](https://github.com/apify/apify-mcp-server/commit/dfead2be809d4418cf75df6e7e06268ded2d572c)) by [@jirispilka](https://github.com/jirispilka), closes [#1503](https://github.com/apify/apify-mcp-server/issues/1503)
- Accept omitted Actor input fields that have a default ([#1539](https://github.com/apify/apify-mcp-server/pull/1539)) ([1ab9e99](https://github.com/apify/apify-mcp-server/commit/1ab9e99e42e08c13da5323e5a91f1fa73745ddbd)) by [@jirispilka](https://github.com/jirispilka), closes [#1513](https://github.com/apify/apify-mcp-server/issues/1513)
- Name storage sibling tools in nextStep only when served ([#1540](https://github.com/apify/apify-mcp-server/pull/1540)) ([108cc21](https://github.com/apify/apify-mcp-server/commit/108cc2133a33ce791e9a5f9cff109032cebadf73)) by [@jirispilka](https://github.com/jirispilka), closes [#1296](https://github.com/apify/apify-mcp-server/issues/1296)


## [0.18.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.18.0) (2026-10-13)

### 🚀 Features

- Add Apify API search, details, and read tools ([#1444](https://github.com/apify/apify-mcp-server/pull/1444)) ([682a540](https://github.com/apify/apify-mcp-server/commit/682a540b2750b0fda3712f85e5262e9c6bee7155)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1443](https://github.com/apify/apify-mcp-server/issues/1443)
- Mark read-only Apify-maintained Actors with limited permissions ([#1451](https://github.com/apify/apify-mcp-server/pull/1451)) ([c7d503c](https://github.com/apify/apify-mcp-server/commit/c7d503c7a3077cbe107df710e9496a0a478d1369)) by [@jirispilka](https://github.com/jirispilka), closes [#973](https://github.com/apify/apify-mcp-server/issues/973)
- Add apify-api-write to call any Apify API write method ([#1445](https://github.com/apify/apify-mcp-server/pull/1445)) ([11e7e7c](https://github.com/apify/apify-mcp-server/commit/11e7e7cc66399fcff2620dd1d80b288da94cf50d)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1443](https://github.com/apify/apify-mcp-server/issues/1443)

### 🐛 Bug Fixes

- Hint for 429 and 5xx errors ([#1456](https://github.com/apify/apify-mcp-server/pull/1456)) ([ced3f1d](https://github.com/apify/apify-mcp-server/commit/ced3f1dd0d67e080aa865e320c93777418241b00)) by [@jsimecek](https://github.com/jsimecek), closes [#1115](https://github.com/apify/apify-mcp-server/issues/1115)
- Attribute runs from the Apify AI agent to the APIFY_AI origin ([#1498](https://github.com/apify/apify-mcp-server/pull/1498)) ([3b37cba](https://github.com/apify/apify-mcp-server/commit/3b37cba32253e005351ed6f4d9d853a11a814036)) by [@vojtechj-apify](https://github.com/vojtechj-apify), closes [#1495](https://github.com/apify/apify-mcp-server/issues/1495)
- Remove instructions that force extra tool calls ([#1504](https://github.com/apify/apify-mcp-server/pull/1504)) ([cb02e17](https://github.com/apify/apify-mcp-server/commit/cb02e17cb8dfac73d14c35333d20f06fd61a4112)) by [@jirispilka](https://github.com/jirispilka), closes [#331](https://github.com/apify/apify-mcp-server/issues/331)
- Keep URL signing key and API token out of responses and logs ([#1508](https://github.com/apify/apify-mcp-server/pull/1508)) ([ce7098c](https://github.com/apify/apify-mcp-server/commit/ce7098c4664d0be30f6527f12a15f9fe46240871)) by [@jirispilka](https://github.com/jirispilka), closes [#330](https://github.com/apify/apify-mcp-server/issues/330)
- **evals:** Make schedule eval runs safe to run in parallel ([#1423](https://github.com/apify/apify-mcp-server/pull/1423)) ([a781d6a](https://github.com/apify/apify-mcp-server/commit/a781d6a23d798334252c6b83f55fbe05b3f3f16f)) by [@jirispilka](https://github.com/jirispilka), closes [#1394](https://github.com/apify/apify-mcp-server/issues/1394)
- Refuse the method query parameter in the API tools ([#1506](https://github.com/apify/apify-mcp-server/pull/1506)) ([22aa888](https://github.com/apify/apify-mcp-server/commit/22aa888e4a87b8176f98919ebaa9eaec7d944af8)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1501](https://github.com/apify/apify-mcp-server/issues/1501)
- Refuse the run-sync GETs in apify-api-read ([#1507](https://github.com/apify/apify-mcp-server/pull/1507)) ([20fef3b](https://github.com/apify/apify-mcp-server/commit/20fef3b4a57f5087a6337cc7be246768aab45591)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1502](https://github.com/apify/apify-mcp-server/issues/1502)
- **evals:** Re-resolve {{uniq}} per retry attempt ([#1516](https://github.com/apify/apify-mcp-server/pull/1516)) ([2039c3c](https://github.com/apify/apify-mcp-server/commit/2039c3c009808c4d0bda19ab498d0cd5bb282773)) by [@jirispilka](https://github.com/jirispilka), closes [#1426](https://github.com/apify/apify-mcp-server/issues/1426)


## [0.17.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.17.4) (2026-10-07)

### 🐛 Bug Fixes

- Stop pointing non-Actor tools at fetch-actor-details ([#1485](https://github.com/apify/apify-mcp-server/pull/1485)) ([d9768ca](https://github.com/apify/apify-mcp-server/commit/d9768ca1c551b5d1d7f5f3bc86e5321d3505c8a6)) by [@daveomri](https://github.com/daveomri), closes [#1214](https://github.com/apify/apify-mcp-server/issues/1214)
- Stop get-dataset-schema calling clean-filtered datasets empty ([#1486](https://github.com/apify/apify-mcp-server/pull/1486)) ([ee4760d](https://github.com/apify/apify-mcp-server/commit/ee4760dedff701935a54c2fca6cef0ace8a6a09e)) by [@daveomri](https://github.com/daveomri), closes [#900](https://github.com/apify/apify-mcp-server/issues/900)


## [0.17.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.17.3) (2026-10-06)

### 🚀 Features

- Add delete-actor tool ([#1439](https://github.com/apify/apify-mcp-server/pull/1439)) ([0387245](https://github.com/apify/apify-mcp-server/commit/0387245ef46954f4ae8cc3e61edfea1f65e0046b)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1417](https://github.com/apify/apify-mcp-server/issues/1417)
- **telemetry:** Add payment_provider to the tool-call Segment event ([#1473](https://github.com/apify/apify-mcp-server/pull/1473)) ([c0d48f0](https://github.com/apify/apify-mcp-server/commit/c0d48f00b18773bc03ac78f3bd6eb7761d823d60)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- **ci:** Wait until npm serves the version before finishing publish ([#1474](https://github.com/apify/apify-mcp-server/pull/1474)) ([88cbc3e](https://github.com/apify/apify-mcp-server/commit/88cbc3e135a78a602f51eb4822449a4392f2eb43)) by [@jirispilka](https://github.com/jirispilka)
- **actors:** Match TIP pilot by Actor full name across environments ([#1476](https://github.com/apify/apify-mcp-server/pull/1476)) ([143b1bc](https://github.com/apify/apify-mcp-server/commit/143b1bca6f92739d842162ffb8e4c9583cae5983)) by [@jirispilka](https://github.com/jirispilka)


## [0.17.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.17.2) (2026-10-05)

### 🚀 Features

- Add get-actor-version tool ([#1450](https://github.com/apify/apify-mcp-server/pull/1450)) ([0c1c93e](https://github.com/apify/apify-mcp-server/commit/0c1c93e10aed623e3c8b93a4137eee127167b9aa)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1460](https://github.com/apify/apify-mcp-server/issues/1460)
- **actors:** Surface run tip from key-value store ([#1363](https://github.com/apify/apify-mcp-server/pull/1363)) ([6830279](https://github.com/apify/apify-mcp-server/commit/683027922c5df28658e2e1d784b071a1aa7574b3)) by [@MQ37](https://github.com/MQ37), closes [#1361](https://github.com/apify/apify-mcp-server/issues/1361)

### 🐛 Bug Fixes

- **actors:** Limit and validate the RAG Web Browser TIP pilot ([#1468](https://github.com/apify/apify-mcp-server/pull/1468)) ([fb731c5](https://github.com/apify/apify-mcp-server/commit/fb731c549fc837e67f0f4b04dd8d243e74f59b56)) by [@jirispilka](https://github.com/jirispilka)


## [0.17.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.17.1) (2026-09-30)

### 🐛 Bug Fixes

- Move get-actor-list out of the default actors category ([#1465](https://github.com/apify/apify-mcp-server/pull/1465)) ([9b2a34c](https://github.com/apify/apify-mcp-server/commit/9b2a34c769da31daeff7005811ef9d144a0a511f)) by [@jirispilka](https://github.com/jirispilka), closes [#1464](https://github.com/apify/apify-mcp-server/issues/1464)


## [0.17.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.17.0) (2026-09-30)

### 🚀 Features

- Add get-actor-build and get-actor-build-log tools ([#1331](https://github.com/apify/apify-mcp-server/pull/1331)) ([3c1744b](https://github.com/apify/apify-mcp-server/commit/3c1744bb3df41a2ee3a3485e06f57c75f9cc39cd)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1352](https://github.com/apify/apify-mcp-server/issues/1352)
- Run against a non-production platform with matching links ([#1422](https://github.com/apify/apify-mcp-server/pull/1422)) ([5199c88](https://github.com/apify/apify-mcp-server/commit/5199c8841c827fb4fd8f7410e1b423f7beea27c3)) by [@mfori](https://github.com/mfori)
- Add build-actor tool ([#1332](https://github.com/apify/apify-mcp-server/pull/1332)) ([624dbd1](https://github.com/apify/apify-mcp-server/commit/624dbd1d5470d1956d0441244a7d17203a51ff54)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1353](https://github.com/apify/apify-mcp-server/issues/1353)
- Add get-actor-build-list tool ([#1431](https://github.com/apify/apify-mcp-server/pull/1431)) ([1435ec6](https://github.com/apify/apify-mcp-server/commit/1435ec6f76187f553363fa71ef7c4a62d639d687)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1407](https://github.com/apify/apify-mcp-server/issues/1407)
- Add get-actor-list tool ([#1434](https://github.com/apify/apify-mcp-server/pull/1434)) ([2e8f026](https://github.com/apify/apify-mcp-server/commit/2e8f026aa916c6a826fd695be182ca281ca4628d)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1415](https://github.com/apify/apify-mcp-server/issues/1415)

### 🐛 Bug Fixes

- State the new published task limits in publish-actor-task ([#1404](https://github.com/apify/apify-mcp-server/pull/1404)) ([18d3a24](https://github.com/apify/apify-mcp-server/commit/18d3a24b5bc278db8d24efa04369d65fceaa0ce3)) by [@Janjiran](https://github.com/Janjiran), closes [#30452](https://github.com/apify/apify-mcp-server/issues/30452)

### 🚜 Refactor

- **x402:** [**breaking**] Drop flat back-compat fields from _meta.x402 ([#1458](https://github.com/apify/apify-mcp-server/pull/1458)) ([90a2d4f](https://github.com/apify/apify-mcp-server/commit/90a2d4fb6047d915d1f1948d6da87951d34dcfdf)) by [@MQ37](https://github.com/MQ37), closes [#892](https://github.com/apify/apify-mcp-server/issues/892)


## [0.16.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.16.0) (2026-09-17)

### 🚀 Features

- [**breaking**] Rename get-actor-log tool to get-actor-run-log ([#1375](https://github.com/apify/apify-mcp-server/pull/1375)) ([e334b9a](https://github.com/apify/apify-mcp-server/commit/e334b9a0ba6af437107876c9ab8e484dc3d93c2b)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1374](https://github.com/apify/apify-mcp-server/issues/1374)
- Add actorId filter to get-actor-run-list ([#1330](https://github.com/apify/apify-mcp-server/pull/1330)) ([5264fe6](https://github.com/apify/apify-mcp-server/commit/5264fe629a5200992c6af3e9176174e49ea35136)) by [@DaveHanns](https://github.com/DaveHanns), closes [#1354](https://github.com/apify/apify-mcp-server/issues/1354)
- Add schedule tools for Actors and tasks ([#1372](https://github.com/apify/apify-mcp-server/pull/1372)) ([ef3783d](https://github.com/apify/apify-mcp-server/commit/ef3783db3b04d3241f7885684b3983a153aebd4f)) by [@Janjiran](https://github.com/Janjiran), closes [#1341](https://github.com/apify/apify-mcp-server/issues/1341)

### 🐛 Bug Fixes

- **evals:** Stop the add-action eval case editing the read-only fixture ([#1384](https://github.com/apify/apify-mcp-server/pull/1384)) ([d88568c](https://github.com/apify/apify-mcp-server/commit/d88568c1d1b28dc205fedd44b340215aae1ef4a4)) by [@Janjiran](https://github.com/Janjiran), closes [#1341](https://github.com/apify/apify-mcp-server/issues/1341)


## [0.15.7](https://github.com/apify/apify-mcp-server/releases/tag/v0.15.7) (2026-09-11)

### 🐛 Bug Fixes

- Let explicit report-problem selection bypass the client blocklist ([#1368](https://github.com/apify/apify-mcp-server/pull/1368)) ([a4dafc4](https://github.com/apify/apify-mcp-server/commit/a4dafc4a95698fe2d3ff5420d58bcda65fbe97eb)) by [@MQ37](https://github.com/MQ37)


## [0.15.6](https://github.com/apify/apify-mcp-server/releases/tag/v0.15.6) (2026-09-10)

### 🚀 Features

- **evals:** Add tool-call mode and one dataset per CI gate ([#1337](https://github.com/apify/apify-mcp-server/pull/1337)) ([29685f9](https://github.com/apify/apify-mcp-server/commit/29685f944909c15aade6fa5564b473e9e218c368)) by [@jirispilka](https://github.com/jirispilka), closes [#260](https://github.com/apify/apify-mcp-server/issues/260)
- Warn when a discovered Actor cannot be run in this session ([#1327](https://github.com/apify/apify-mcp-server/pull/1327)) ([c27c7bd](https://github.com/apify/apify-mcp-server/commit/c27c7bd9959c8fb006aabe088b09076b68baa3cf)) by [@MQ37](https://github.com/MQ37), closes [#231](https://github.com/apify/apify-mcp-server/issues/231)
- Track ?client= URL param in Segment telemetry ([#1344](https://github.com/apify/apify-mcp-server/pull/1344)) ([eeedb06](https://github.com/apify/apify-mcp-server/commit/eeedb06bb5fc1ee368b957b80f6cb29f52f9729e)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Stop enforcing enum values dropped by input-schema truncation ([#1258](https://github.com/apify/apify-mcp-server/pull/1258)) ([3843245](https://github.com/apify/apify-mcp-server/commit/384324589f142b672db38a5d07624c5fb6c8ae12)) by [@MQ37](https://github.com/MQ37), closes [#1253](https://github.com/apify/apify-mcp-server/issues/1253)
- Gate every cross-tool mention in server instructions behind the session&#x27;s tool set ([#1334](https://github.com/apify/apify-mcp-server/pull/1334)) ([49243e9](https://github.com/apify/apify-mcp-server/commit/49243e97adf61b1e8ef4eb521aa3e5ed2e104708)) by [@MQ37](https://github.com/MQ37), closes [#266](https://github.com/apify/apify-mcp-server/issues/266)
- Gate call-actor mentions when the tool is absent from the session ([#1326](https://github.com/apify/apify-mcp-server/pull/1326)) ([aa9f7b3](https://github.com/apify/apify-mcp-server/commit/aa9f7b377729f6b0fcb1c7ae40aaf845cc0b2c6b)) by [@MQ37](https://github.com/MQ37), closes [#232](https://github.com/apify/apify-mcp-server/issues/232)
- Stop pairing call-actor-widget and get-actor-run-widget ([#1357](https://github.com/apify/apify-mcp-server/pull/1357)) ([6355724](https://github.com/apify/apify-mcp-server/commit/63557245691f043fe9149b7ffd08c3cff54a3b99)) by [@MQ37](https://github.com/MQ37)


## [0.15.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.15.5) (2026-09-09)

### 🚀 Features

- **evals:** Add --claude-judge to run the judge on the Agent SDK ([#1299](https://github.com/apify/apify-mcp-server/pull/1299)) ([737b748](https://github.com/apify/apify-mcp-server/commit/737b748a9159ab5f4098535f51e34d2848dd6f1f)) by [@jirispilka](https://github.com/jirispilka)
- **evals:** Add web-fetch and web-tools-selection eval suites ([#1300](https://github.com/apify/apify-mcp-server/pull/1300)) ([23b94c0](https://github.com/apify/apify-mcp-server/commit/23b94c07f7cc373ac2d1276f4e4fa67d6658fecd)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Use canonical Apify docs MCP URL in server card ([#1325](https://github.com/apify/apify-mcp-server/pull/1325)) ([2d1c6dc](https://github.com/apify/apify-mcp-server/commit/2d1c6dcace8ea75c30b056b14f78241f341ffc48)) by [@marekh19](https://github.com/marekh19)


## [0.15.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.15.4) (2026-09-02)

### 🚀 Features

- Run&#x2F;standby mode decision table for Actor tool loading ([#1278](https://github.com/apify/apify-mcp-server/pull/1278)) ([76f91b6](https://github.com/apify/apify-mcp-server/commit/76f91b6284ab975c63d45858543ce2d3f19814b8)) by [@jirispilka](https://github.com/jirispilka), closes [#1208](https://github.com/apify/apify-mcp-server/issues/1208)
- **evals:** Add task-tool workflow eval suites ([#1294](https://github.com/apify/apify-mcp-server/pull/1294)) ([43b2c48](https://github.com/apify/apify-mcp-server/commit/43b2c486eab20d00884a20898b7e50eae6ca429f)) by [@jirispilka](https://github.com/jirispilka), closes [#1288](https://github.com/apify/apify-mcp-server/issues/1288)
- Expand MCP server card to hybrid registry shape ([#1318](https://github.com/apify/apify-mcp-server/pull/1318)) ([de3bb58](https://github.com/apify/apify-mcp-server/commit/de3bb58ef8dbfa18cfff89c9d1841e69adaa0131)) by [@marekh19](https://github.com/marekh19), closes [#790](https://github.com/apify/apify-mcp-server/issues/790)

### 🐛 Bug Fixes

- Redact tokens from local conformance output ([#1315](https://github.com/apify/apify-mcp-server/pull/1315)) ([c3c5f6f](https://github.com/apify/apify-mcp-server/commit/c3c5f6f09510062b298c26076f2504b393553855)) by [@SomSamantray](https://github.com/SomSamantray), closes [#1245](https://github.com/apify/apify-mcp-server/issues/1245)


## [0.15.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.15.3) (2026-08-26)

### 🐛 Bug Fixes

- Require default alias on actorRunOutputSchema storage maps ([#1311](https://github.com/apify/apify-mcp-server/pull/1311)) ([158a440](https://github.com/apify/apify-mcp-server/commit/158a44022bcd37ab5a20004b8726c78c95f754f9)) by [@MQ37](https://github.com/MQ37), closes [#1121](https://github.com/apify/apify-mcp-server/issues/1121)


## [0.15.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.15.2) (2026-08-25)

### 🚀 Features

- Prefix MCP-proxied tool names with Actor tool name ([#1279](https://github.com/apify/apify-mcp-server/pull/1279)) ([145460d](https://github.com/apify/apify-mcp-server/commit/145460d8363acd43e09cc49922a3d3464a6e3c8d)) by [@jirispilka](https://github.com/jirispilka), closes [#1277](https://github.com/apify/apify-mcp-server/issues/1277)
- **evals:** Trace the agent conversation to Langfuse ([#1239](https://github.com/apify/apify-mcp-server/pull/1239)) ([0396e67](https://github.com/apify/apify-mcp-server/commit/0396e67f679011838927661b315231c6d3dd188a)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Return task input verbatim and align task tools with the API ([#1293](https://github.com/apify/apify-mcp-server/pull/1293)) ([91ee491](https://github.com/apify/apify-mcp-server/commit/91ee491b7337575f8ba747ad7b39d64815659d4c)) by [@jirispilka](https://github.com/jirispilka)
- Add apify&#x2F;web-fetch as a default Actor tool ([#1298](https://github.com/apify/apify-mcp-server/pull/1298)) ([67a8750](https://github.com/apify/apify-mcp-server/commit/67a8750b8e0c302018a2e048a03be59cf3500beb)) by [@jirispilka](https://github.com/jirispilka)
- Return input schema on start() invalid-input errors ([#1275](https://github.com/apify/apify-mcp-server/pull/1275)) ([df612ef](https://github.com/apify/apify-mcp-server/commit/df612ef571b2866f2541823d3d31ff4b86f1aa23)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Gate the Actor-not-found recovery hint on the loaded tools ([#1302](https://github.com/apify/apify-mcp-server/pull/1302)) ([9876f54](https://github.com/apify/apify-mcp-server/commit/9876f54780042bb1a34eef9301fc3bb0ab18ce39)) by [@jirispilka](https://github.com/jirispilka)
- Keep cross-tool references out of task tool summaries ([#1295](https://github.com/apify/apify-mcp-server/pull/1295)) ([7061e3e](https://github.com/apify/apify-mcp-server/commit/7061e3e6e2649fdb9ce9d85947f1cdc01f9021d0)) by [@jirispilka](https://github.com/jirispilka)
- Remove misleading dataset metadata error on abort (closes #1183) ([#1200](https://github.com/apify/apify-mcp-server/pull/1200)) ([bcce612](https://github.com/apify/apify-mcp-server/commit/bcce612c45dba4bb2d2974c1984f53c460ca17ba)) by [@RohithPariki](https://github.com/RohithPariki), closes [#1183](https://github.com/apify/apify-mcp-server/issues/1183)


## [0.15.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.15.1) (2026-08-20)

### 🚀 Features

- Add actor tasks ([#1235](https://github.com/apify/apify-mcp-server/pull/1235)) ([8d3da8d](https://github.com/apify/apify-mcp-server/commit/8d3da8d5ecf8b5859a603ac85a3738fc59e6f5da)) by [@Janjiran](https://github.com/Janjiran), closes [#29471](https://github.com/apify/apify-mcp-server/issues/29471)
- Extend official Apify usernames beyond apify ([#1285](https://github.com/apify/apify-mcp-server/pull/1285)) ([68ebec3](https://github.com/apify/apify-mcp-server/commit/68ebec318bc2fe4d86a88845027ceb10d4fdaf2b)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Return not-found error from get-actor-log for missing runs ([#1234](https://github.com/apify/apify-mcp-server/pull/1234)) ([702ab5e](https://github.com/apify/apify-mcp-server/commit/702ab5efa9887fefa308304175eda3da3552441f)) by [@jirispilka](https://github.com/jirispilka), closes [#1193](https://github.com/apify/apify-mcp-server/issues/1193)


## [0.15.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.15.0) (2026-08-19)

### 🚀 Features

- [**breaking**] Run workflow evals as Langfuse experiments ([#1224](https://github.com/apify/apify-mcp-server/pull/1224)) ([316d640](https://github.com/apify/apify-mcp-server/commit/316d6404e50af2ead4770a94a96168ae4f0bfa5d)) by [@RobertCrupa](https://github.com/RobertCrupa)
- **evals:** Run workflow evals on the Claude Agent SDK ([#1238](https://github.com/apify/apify-mcp-server/pull/1238)) ([de46c3e](https://github.com/apify/apify-mcp-server/commit/de46c3eff0af721192b3fd5fca80e044e9aef81b)) by [@RobertCrupa](https://github.com/RobertCrupa)

### 🐛 Bug Fixes

- Stop filterSchemaProperties from writing phantom default&#x2F;prefill keys ([#1257](https://github.com/apify/apify-mcp-server/pull/1257)) ([db7a7ce](https://github.com/apify/apify-mcp-server/commit/db7a7cea53b8f9e0a9e149c7fd40048f05cd23ac)) by [@MQ37](https://github.com/MQ37), closes [#1266](https://github.com/apify/apify-mcp-server/issues/1266)
- Correct tool descriptions naming absent tools or wrong output ([#1261](https://github.com/apify/apify-mcp-server/pull/1261)) ([c5d3928](https://github.com/apify/apify-mcp-server/commit/c5d3928b1cb9e0f4b9891ad015411c6472c26e70)) by [@jirispilka](https://github.com/jirispilka)


## [0.14.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.14.3) (2026-08-12)

### 🚀 Features

- Trace workflow evals to Langfuse ([#1223](https://github.com/apify/apify-mcp-server/pull/1223)) ([8280936](https://github.com/apify/apify-mcp-server/commit/8280936157946ca5954618a59deed1c46778e117)) by [@RobertCrupa](https://github.com/RobertCrupa)

### 🐛 Bug Fixes

- Recover widget structuredContent stripped by Claude Desktop ([#1187](https://github.com/apify/apify-mcp-server/pull/1187)) ([94dcfe3](https://github.com/apify/apify-mcp-server/commit/94dcfe3b13e0baef94f1d0f5155f0044b02f42df)) by [@jirispilka](https://github.com/jirispilka)
- Align Node floor to 22 and drop dead smithery.yaml ([#1210](https://github.com/apify/apify-mcp-server/pull/1210)) ([6c4ac08](https://github.com/apify/apify-mcp-server/commit/6c4ac08c6a7e3b11d075dd7d1684d05599a50728)) by [@jirispilka](https://github.com/jirispilka)
- Normalize judge verdict casing instead of erroring the item ([#1222](https://github.com/apify/apify-mcp-server/pull/1222)) ([51baeb4](https://github.com/apify/apify-mcp-server/commit/51baeb412925154c45678b5f73dac18f2c544b7e)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Hardcode apify&#x2F;code-runtime Actor ID for full-README bypass ([#1123](https://github.com/apify/apify-mcp-server/pull/1123)) ([3647cc4](https://github.com/apify/apify-mcp-server/commit/3647cc4a219a679db43f14ff52ed613dfb65936e)) by [@MQ37](https://github.com/MQ37)


## [0.14.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.14.2) (2026-08-05)

### 🐛 Bug Fixes

- Parallelize integration test suite ([#1137](https://github.com/apify/apify-mcp-server/pull/1137)) ([a42e66f](https://github.com/apify/apify-mcp-server/commit/a42e66f6cedf9419f9d9e6213579050bb1774949)) by [@MQ37](https://github.com/MQ37)
- Honor AbortSignal on Actor-MCP calls and hash-dedupe proxy names ([#1185](https://github.com/apify/apify-mcp-server/pull/1185)) ([7b24c9e](https://github.com/apify/apify-mcp-server/commit/7b24c9e3609958f276d00f9547d61a2c6773f379)) by [@Ayush7614](https://github.com/Ayush7614)
- Stop reporting a cancelled Actor-MCP call as a failure ([#1197](https://github.com/apify/apify-mcp-server/pull/1197)) ([cbbfb79](https://github.com/apify/apify-mcp-server/commit/cbbfb79b0aa4c0e426fcf328b484325e76717f4c)) by [@vojtechj-apify](https://github.com/vojtechj-apify)


## [0.14.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.14.1) (2026-07-31)

### 🚀 Features

- Add outputSchema to report-problem and get-actor-log ([#1175](https://github.com/apify/apify-mcp-server/pull/1175)) ([21bb370](https://github.com/apify/apify-mcp-server/commit/21bb370170b811b665ba869240862f2c854819df)) by [@jirispilka](https://github.com/jirispilka), closes [#1159](https://github.com/apify/apify-mcp-server/issues/1159), [#1160](https://github.com/apify/apify-mcp-server/issues/1160)

### 🐛 Bug Fixes

- Remove gameable Runs succeeded stat from actor search&#x2F;details ([#1182](https://github.com/apify/apify-mcp-server/pull/1182)) ([7142233](https://github.com/apify/apify-mcp-server/commit/7142233d5fca240b1094b516d3d6972a4d35d586)) by [@MQ37](https://github.com/MQ37)


## [0.14.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.14.0) (2026-07-29)

### 🚀 Features

- Serve 2026-07-28 MCP requests from a stateless adapter ([#1165](https://github.com/apify/apify-mcp-server/pull/1165)) ([6aae6c7](https://github.com/apify/apify-mcp-server/commit/6aae6c722020b0fc06915ffc11a32420e9edb510)) by [@jirispilka](https://github.com/jirispilka), closes [#1140](https://github.com/apify/apify-mcp-server/issues/1140)

### 🐛 Bug Fixes

- Drop validator nulling in close() that threw on frozen entries ([#1163](https://github.com/apify/apify-mcp-server/pull/1163)) ([9d0acda](https://github.com/apify/apify-mcp-server/commit/9d0acda8aa2dc00241c14d703f5b8a89007e0589)) by [@jirispilka](https://github.com/jirispilka)

### 🚜 Refactor

- [**breaking**] Separate legacy MCP wiring from ActorsMcpServer ([#1155](https://github.com/apify/apify-mcp-server/pull/1155)) ([5ebe0d8](https://github.com/apify/apify-mcp-server/commit/5ebe0d84cdaa1c0cc10d86b65c78c61c609f7fae)) by [@jirispilka](https://github.com/jirispilka), closes [#1147](https://github.com/apify/apify-mcp-server/issues/1147)


## [0.13.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.13.0) (2026-07-27)

### 🚀 Features

- [**breaking**] Delete add-actor implementation (stateless migration PR 2) ([#1144](https://github.com/apify/apify-mcp-server/pull/1144)) ([4562136](https://github.com/apify/apify-mcp-server/commit/4562136999ddb2377949992e73226266c8ae08a1)) by [@MQ37](https://github.com/MQ37), closes [#1131](https://github.com/apify/apify-mcp-server/issues/1131)


## [0.12.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.12.0) (2026-07-23)

### 🚀 Features

- Attribute Apify AI runs with the APIFY_AI origin ([#1117](https://github.com/apify/apify-mcp-server/pull/1117)) ([780fd40](https://github.com/apify/apify-mcp-server/commit/780fd40a7707633b1dcfc8060cc906fb4f8bd5b3)) by [@jirispilka](https://github.com/jirispilka)
- [**breaking**] Cut off add-actor tool selection, substitute call-actor ([#1127](https://github.com/apify/apify-mcp-server/pull/1127)) ([432289e](https://github.com/apify/apify-mcp-server/commit/432289ebdf6ab08a88f76e3e29df4ea14b4544e2)) by [@MQ37](https://github.com/MQ37), closes [#1129](https://github.com/apify/apify-mcp-server/issues/1129)


## [0.11.7](https://github.com/apify/apify-mcp-server/releases/tag/v0.11.7) (2026-07-21)

### 🚀 Features

- Storage as resources ([#1003](https://github.com/apify/apify-mcp-server/pull/1003)) ([b46668b](https://github.com/apify/apify-mcp-server/commit/b46668bd98a14e776e6e86ecb2e6f0d43d86dbd5)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Unify storage tool descriptions (#885) ([#1089](https://github.com/apify/apify-mcp-server/pull/1089)) ([1d34dbf](https://github.com/apify/apify-mcp-server/commit/1d34dbfc0d01fefccc1900bd2aa62daad3532bb4)) by [@jirispilka](https://github.com/jirispilka), closes [#885](https://github.com/apify/apify-mcp-server/issues/885)

### 🐛 Bug Fixes

- Propagate auth errors instead of reporting Actor not found ([#1102](https://github.com/apify/apify-mcp-server/pull/1102)) ([fa5c3db](https://github.com/apify/apify-mcp-server/commit/fa5c3db718c4fbe22572012bacc1104d61303ed7)) by [@MQ37](https://github.com/MQ37)
- SoftFail observed Mezmo client and upstream noise ([#1118](https://github.com/apify/apify-mcp-server/pull/1118)) ([9684988](https://github.com/apify/apify-mcp-server/commit/9684988453e588d72b05798ca97505715cc89b08)) by [@jirispilka](https://github.com/jirispilka)


## [0.11.6](https://github.com/apify/apify-mcp-server/releases/tag/v0.11.6) (2026-07-16)

### 🚀 Features

- Add report-problem tool for agents to report issues ([#1050](https://github.com/apify/apify-mcp-server/pull/1050)) ([76586f4](https://github.com/apify/apify-mcp-server/commit/76586f4dd9f3c3c5cdbbde02c38e4d0ad562a360)) by [@RobertCrupa](https://github.com/RobertCrupa), closes [#748](https://github.com/apify/apify-mcp-server/issues/748)

### 🐛 Bug Fixes

- Resolve pre-flight task failures synchronously ([#1080](https://github.com/apify/apify-mcp-server/pull/1080)) ([64905c7](https://github.com/apify/apify-mcp-server/commit/64905c7627a476b04d3a8ce96d30d3c046c1e7b5)) by [@jirispilka](https://github.com/jirispilka), closes [#684](https://github.com/apify/apify-mcp-server/issues/684)


## [0.11.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.11.5) (2026-07-08)


## [0.11.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.11.5) (2026-07-08)


## [0.11.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.11.5) (2026-07-02)

### 🚀 Features

- Surface multiple datasets, kv-stores ([#987](https://github.com/apify/apify-mcp-server/pull/987)) ([6b48228](https://github.com/apify/apify-mcp-server/commit/6b482281ff0aed04a90da8ecf9dc240a50e70f0d)) by [@jirispilka](https://github.com/jirispilka), closes [#912](https://github.com/apify/apify-mcp-server/issues/912)
- **tools:** Nudge clients to refresh tool list after add-actor ([#1026](https://github.com/apify/apify-mcp-server/pull/1026)) ([920e289](https://github.com/apify/apify-mcp-server/commit/920e28903c37b1287158a2c1934db9e4d3de6441)) by [@vjsai](https://github.com/vjsai), closes [#851](https://github.com/apify/apify-mcp-server/issues/851)
- Hint field filtering in get-dataset-items description ([#1032](https://github.com/apify/apify-mcp-server/pull/1032)) ([f2c7a1a](https://github.com/apify/apify-mcp-server/commit/f2c7a1add94cdd784e2c97b8fec0e4e83432a0af)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Add large-dataset and scraper workflow eval cases ([#1033](https://github.com/apify/apify-mcp-server/pull/1033)) ([b755213](https://github.com/apify/apify-mcp-server/commit/b755213bf8dbffa2aa2224f68cb0f03c722c662a)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Add byte&#x2F;token cost metrics to workflow evals ([#1031](https://github.com/apify/apify-mcp-server/pull/1031)) ([e101595](https://github.com/apify/apify-mcp-server/commit/e1015957a2bfcef01f2a7b5753a574ece8c0d258)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Drop raw schema from get-dataset; stop nudging schema tool ([#986](https://github.com/apify/apify-mcp-server/pull/986)) ([fb5c418](https://github.com/apify/apify-mcp-server/commit/fb5c418ad84fb93ad779c1cd9ca32140b0c556d9)) by [@jirispilka](https://github.com/jirispilka), closes [#882](https://github.com/apify/apify-mcp-server/issues/882)
- Cap search-apify-docs output with Algolia snippeting ([#1046](https://github.com/apify/apify-mcp-server/pull/1046)) ([59aad9b](https://github.com/apify/apify-mcp-server/commit/59aad9b3d02b12eff7e8c9a5b4df3d9c05b213cf)) by [@vojtechj-apify](https://github.com/vojtechj-apify), closes [#1042](https://github.com/apify/apify-mcp-server/issues/1042)

### 🐛 Bug Fixes

- Preserve empty key-value store record value in structuredContent ([#1023](https://github.com/apify/apify-mcp-server/pull/1023)) ([38f142a](https://github.com/apify/apify-mcp-server/commit/38f142a037dfea1b8bfdbf46eedd05d99835efaf)) by [@RobertCrupa](https://github.com/RobertCrupa)
- Align search-actors schema with output, trim redundant pricing ([#1036](https://github.com/apify/apify-mcp-server/pull/1036)) ([743774b](https://github.com/apify/apify-mcp-server/commit/743774bd93446aef6bbc744507d99f3233d09d57)) by [@mvanhorn](https://github.com/mvanhorn), closes [#889](https://github.com/apify/apify-mcp-server/issues/889)


## [0.11.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.11.4) (2026-06-24)

### 🐛 Bug Fixes

- Hints and abort-actor-run ([#1010](https://github.com/apify/apify-mcp-server/pull/1010)) ([719602a](https://github.com/apify/apify-mcp-server/commit/719602a0022c856fba13dff9a622ca16d6bdd840)) by [@jirispilka](https://github.com/jirispilka), closes [#1007](https://github.com/apify/apify-mcp-server/issues/1007)
- Handle task expiration gracefully when storing results ([#1012](https://github.com/apify/apify-mcp-server/pull/1012)) ([019a7a9](https://github.com/apify/apify-mcp-server/commit/019a7a958e0412f7a8bf123c8e3ac18862945b4f)) by [@jirispilka](https://github.com/jirispilka), closes [#1011](https://github.com/apify/apify-mcp-server/issues/1011)
- **streamable-http:** Correct session lifecycle ([#1006](https://github.com/apify/apify-mcp-server/pull/1006)) ([320faf8](https://github.com/apify/apify-mcp-server/commit/320faf87e4baa90c2d9ce4192f0894233c5f7a33)) by [@jstar0](https://github.com/jstar0), closes [#918](https://github.com/apify/apify-mcp-server/issues/918)
- Add top-level Tool.title per MCP 2025-11-25 ([#1013](https://github.com/apify/apify-mcp-server/pull/1013)) ([176cd08](https://github.com/apify/apify-mcp-server/commit/176cd082af8c95ea338dc98f55635bb4964bc5e2)) by [@vjsai](https://github.com/vjsai), closes [#729](https://github.com/apify/apify-mcp-server/issues/729)
- Resolve dataset tool schema&#x2F;description inconsistencies ([#1008](https://github.com/apify/apify-mcp-server/pull/1008)) ([f3ab40a](https://github.com/apify/apify-mcp-server/commit/f3ab40a7254664aad3eb4526b9d4a80b0094f790)) by [@surya16122114](https://github.com/surya16122114)
- Detect standalone &quot;error&quot; word for Mezmo promotion rule ([#1022](https://github.com/apify/apify-mcp-server/pull/1022)) ([9575bd1](https://github.com/apify/apify-mcp-server/commit/9575bd11cc68ee444a50cc1e95a9813c4223a617)) by [@jirispilka](https://github.com/jirispilka)


## [0.11.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.11.3) (2026-06-22)

### 🚀 Features

- **telemetry:** Correlate tool calls to runs and storages ([#983](https://github.com/apify/apify-mcp-server/pull/983)) ([af7761c](https://github.com/apify/apify-mcp-server/commit/af7761c8ebc3624c76947f0c829d39bd94d1ca14)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- **cache:** Scope Actor definition cache to its owner ([#985](https://github.com/apify/apify-mcp-server/pull/985)) ([2dc6c21](https://github.com/apify/apify-mcp-server/commit/2dc6c21f9664225c4ce0561df999c07ad2eb4b25)) by [@MQ37](https://github.com/MQ37)
- **logging:** SoftFail the send-path-wrapped &#x27;No connection established&#x27; fault ([#1014](https://github.com/apify/apify-mcp-server/pull/1014)) ([d280ffe](https://github.com/apify/apify-mcp-server/commit/d280ffe6263354edc6d3c47ce7a4f6ac52d422dc)) by [@MQ37](https://github.com/MQ37)


## [0.11.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.11.2) (2026-06-15)

### 🚀 Features

- Surface dataset size hints to guide large-output fetches ([#932](https://github.com/apify/apify-mcp-server/pull/932)) ([750b784](https://github.com/apify/apify-mcp-server/commit/750b784329e93405cc927ef30f7092a653dda5ce)) by [@jirispilka](https://github.com/jirispilka), closes [#878](https://github.com/apify/apify-mcp-server/issues/878)

### 🐛 Bug Fixes

- Classify MCP protocol errors as client faults, not server errors ([#989](https://github.com/apify/apify-mcp-server/pull/989)) ([b896332](https://github.com/apify/apify-mcp-server/commit/b896332002728ef691bfbead5b56a76a130f10ed)) by [@jirispilka](https://github.com/jirispilka)
- **ajv:** Raise schema cap to 256 KB and soft-log oversized-schema errors ([#999](https://github.com/apify/apify-mcp-server/pull/999)) ([b609f6a](https://github.com/apify/apify-mcp-server/commit/b609f6a5916f1c325477706bebffd70e9086e8e5)) by [@MQ37](https://github.com/MQ37)


## [0.11.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.11.1) (2026-06-15)

### 🚀 Features

- Return personalized Console links for Console UI token sessions ([#958](https://github.com/apify/apify-mcp-server/pull/958)) ([283322d](https://github.com/apify/apify-mcp-server/commit/283322d5bffd1d5a062200a9faaa0dce0852edbe)) by [@vojtechj-apify](https://github.com/vojtechj-apify)

### 🐛 Bug Fixes

- Return binary key-value store records as MCP content blocks ([#964](https://github.com/apify/apify-mcp-server/pull/964)) ([59dec22](https://github.com/apify/apify-mcp-server/commit/59dec2281ca368faf31f400d4acb4536df028f2c)) by [@RobertCrupa](https://github.com/RobertCrupa), closes [#883](https://github.com/apify/apify-mcp-server/issues/883)
- Add format to verification steps in AGENTS.md ([#990](https://github.com/apify/apify-mcp-server/pull/990)) ([c8755ae](https://github.com/apify/apify-mcp-server/commit/c8755aeef56d1d87d74eedd6e85e7e910d4dd0fe)) by [@RobertCrupa](https://github.com/RobertCrupa)
- **ajv:** Prevent ReDoS and compile-time DoS from untrusted schemas ([#991](https://github.com/apify/apify-mcp-server/pull/991)) ([ab55c5a](https://github.com/apify/apify-mcp-server/commit/ab55c5ad63d07c711a707a1bcca03694fdf33171)) by [@MQ37](https://github.com/MQ37)
- **mcp:** Contain webServerMcpPath origin errors to one actor during tool load ([#984](https://github.com/apify/apify-mcp-server/pull/984)) ([e7dfdea](https://github.com/apify/apify-mcp-server/commit/e7dfdeaa931317dfe6e5af9862d3409f65b2d1e7)) by [@MQ37](https://github.com/MQ37)


## [0.11.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.11.0) (2026-06-11)

### 🚀 Features

- Extract server info into reusable getServerInfo() function ([#957](https://github.com/apify/apify-mcp-server/pull/957)) ([477b7b3](https://github.com/apify/apify-mcp-server/commit/477b7b3ffb988cc8be42f093aaef94f64f269cf3)) by [@jirispilka](https://github.com/jirispilka), closes [#955](https://github.com/apify/apify-mcp-server/issues/955)
- Add structured output to remaining storage tools ([#965](https://github.com/apify/apify-mcp-server/pull/965)) ([2be856e](https://github.com/apify/apify-mcp-server/commit/2be856e7dab09ae34f1fb113e814e9ebf58afe00)) by [@RobertCrupa](https://github.com/RobertCrupa), closes [#884](https://github.com/apify/apify-mcp-server/issues/884)

### ⚙️ Miscellaneous Tasks

- [**breaking**] Remove legacy SSE server transport ([#960](https://github.com/apify/apify-mcp-server/pull/960)) ([7e6bb1a](https://github.com/apify/apify-mcp-server/commit/7e6bb1a5750120104e2065632025942cab3da15b)) by [@MQ37](https://github.com/MQ37), closes [#162](https://github.com/apify/apify-mcp-server/issues/162)


## [0.10.13](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.13) (2026-06-10)

### 🚀 Features

- **tools:** TOON-encode list responses with structuredContent + outputSchema ([#950](https://github.com/apify/apify-mcp-server/pull/950)) ([9ddda0e](https://github.com/apify/apify-mcp-server/commit/9ddda0ebc0ed3b7b1bfe698c26af007702249cb5)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- **payments:** Widen paid-tool outputSchema to accept x402 PaymentRequired (#917) ([#956](https://github.com/apify/apify-mcp-server/pull/956)) ([7874ce2](https://github.com/apify/apify-mcp-server/commit/7874ce279e7bfd87102c783f83ceb042eb123dbf)) by [@MQ37](https://github.com/MQ37), closes [#917](https://github.com/apify/apify-mcp-server/issues/917)
- Expose stdio CLI version ([#963](https://github.com/apify/apify-mcp-server/pull/963)) ([fd289f0](https://github.com/apify/apify-mcp-server/commit/fd289f04cd335a9992316f9bea2f50c6ab9472a8)) by [@wowsofine](https://github.com/wowsofine)
- Wrong default telemetry for isError without classification ([#961](https://github.com/apify/apify-mcp-server/pull/961)) ([a48d2b3](https://github.com/apify/apify-mcp-server/commit/a48d2b3b2f0d22fa04db820d1fd11d3a0af8d423)) by [@mvanhorn](https://github.com/mvanhorn), closes [#936](https://github.com/apify/apify-mcp-server/issues/936)


## [0.10.12](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.12) (2026-06-04)

### 🚀 Features

- Truncate inputFields in search-actors structured output ([#947](https://github.com/apify/apify-mcp-server/pull/947)) ([afbe963](https://github.com/apify/apify-mcp-server/commit/afbe9630f4b3018637e1cabcb688b51b6dc471ea)) by [@mvanhorn](https://github.com/mvanhorn), closes [#888](https://github.com/apify/apify-mcp-server/issues/888)

### 🐛 Bug Fixes

- Remove x-apify-authorization header support from dev server ([#934](https://github.com/apify/apify-mcp-server/pull/934)) ([bf2d5a2](https://github.com/apify/apify-mcp-server/commit/bf2d5a2bc6f8c29a021b386ef6980272b5cdab3d)) by [@jirispilka](https://github.com/jirispilka)


## [0.10.11](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.11) (2026-05-28)

### 🐛 Bug Fixes

- **mcp:** Validate webServerMcpPath stays within Actor standby origin ([#927](https://github.com/apify/apify-mcp-server/pull/927)) ([ef686d7](https://github.com/apify/apify-mcp-server/commit/ef686d77da3d3c86c30b2ae24218d756aa38e09c)) by [@MQ37](https://github.com/MQ37)


## [0.10.11](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.11) (2026-05-28)

### 🐛 Bug Fixes

- **mcp:** Validate webServerMcpPath stays within Actor standby origin ([#927](https://github.com/apify/apify-mcp-server/pull/927)) ([ef686d7](https://github.com/apify/apify-mcp-server/commit/ef686d77da3d3c86c30b2ae24218d756aa38e09c)) by [@MQ37](https://github.com/MQ37)


## [0.10.10](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.10) (2026-05-27)

### 🐛 Bug Fixes

- Update README to clarify tool selection and enhance descriptions ([#920](https://github.com/apify/apify-mcp-server/pull/920)) ([ba1f164](https://github.com/apify/apify-mcp-server/commit/ba1f1648084e50161bf6b21870e02e10f41c2c3d)) by [@jirispilka](https://github.com/jirispilka)


## [0.10.9](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.9) (2026-05-26)

### 🐛 Bug Fixes

- **payments:** Reject standby Actors and sanitize loader errors under agentic payments ([#893](https://github.com/apify/apify-mcp-server/pull/893)) ([639b4bc](https://github.com/apify/apify-mcp-server/commit/639b4bc2a61edd393908f438ebd5df2b8616129c)) by [@MQ37](https://github.com/MQ37), closes [#875](https://github.com/apify/apify-mcp-server/issues/875)
- Add get-actor-run to auto-injected tools and update related tests ([#909](https://github.com/apify/apify-mcp-server/pull/909)) ([c5eb2e4](https://github.com/apify/apify-mcp-server/commit/c5eb2e49a62b15a3a09e1a7f5272950b0fa7cbcd)) by [@jirispilka](https://github.com/jirispilka), closes [#908](https://github.com/apify/apify-mcp-server/issues/908)


## [0.10.8](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.8) (2026-05-21)

### 🚀 Features

- **x402:** Expose multi-scheme accepts[] and structuredContent ([#876](https://github.com/apify/apify-mcp-server/pull/876)) ([acf6030](https://github.com/apify/apify-mcp-server/commit/acf6030ecb574eddd6af650d51d9f69a33501d8c)) by [@MQ37](https://github.com/MQ37), closes [#169](https://github.com/apify/apify-mcp-server/issues/169)

### 🐛 Bug Fixes

- Unify search-actors keywords description across variants ([#868](https://github.com/apify/apify-mcp-server/pull/868)) ([c6c7d41](https://github.com/apify/apify-mcp-server/commit/c6c7d41d95caca7c243ccb55c798f675eee8080b)) by [@vojtechj-apify](https://github.com/vojtechj-apify), closes [#833](https://github.com/apify/apify-mcp-server/issues/833)
- **docker:** Repair pnpm deploy and add build smoke test to CI ([#870](https://github.com/apify/apify-mcp-server/pull/870)) ([6ade7b8](https://github.com/apify/apify-mcp-server/commit/6ade7b8fd3f661e9bce503e527b645507eb3b63f)) by [@MQ37](https://github.com/MQ37)
- **ci:** Replace npx with pnpm dlx; lower node engine to 20 ([#871](https://github.com/apify/apify-mcp-server/pull/871)) ([6d63ae3](https://github.com/apify/apify-mcp-server/commit/6d63ae31f2df3639e4c82ea496c5adb1abad328e)) by [@MQ37](https://github.com/MQ37)
- **ci:** Switch pkg-pr-new to pnpm pack; restore Node 22 minimum ([#874](https://github.com/apify/apify-mcp-server/pull/874)) ([b28a65e](https://github.com/apify/apify-mcp-server/commit/b28a65e6a12b6fd3fe049ad5c01928ddfab42a95)) by [@MQ37](https://github.com/MQ37)
- **ci:** Swap npm show for pnpm view in before-beta-release script ([#877](https://github.com/apify/apify-mcp-server/pull/877)) ([48dee51](https://github.com/apify/apify-mcp-server/commit/48dee5114ddd88afaf4ffb726e10afd3f5d79791)) by [@MQ37](https://github.com/MQ37)
- Merge dataset item schemas across heterogeneous shapes ([#854](https://github.com/apify/apify-mcp-server/pull/854)) ([f2691c0](https://github.com/apify/apify-mcp-server/commit/f2691c09510fb2cf485731f322a23265fb2ee7df)) by [@MQ37](https://github.com/MQ37)
- **ci:** Repair mcpb package build under pnpm 11 ([#896](https://github.com/apify/apify-mcp-server/pull/896)) ([61a0787](https://github.com/apify/apify-mcp-server/commit/61a07877ca11af9df54bd61c296336962248220c)) by [@MQ37](https://github.com/MQ37)


## [0.10.7](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.7) (2026-05-21)

### 🚀 Features

- **x402:** Expose multi-scheme accepts[] and structuredContent ([#876](https://github.com/apify/apify-mcp-server/pull/876)) ([acf6030](https://github.com/apify/apify-mcp-server/commit/acf6030ecb574eddd6af650d51d9f69a33501d8c)) by [@MQ37](https://github.com/MQ37), closes [#169](https://github.com/apify/apify-mcp-server/issues/169)

### 🐛 Bug Fixes

- Unify search-actors keywords description across variants ([#868](https://github.com/apify/apify-mcp-server/pull/868)) ([c6c7d41](https://github.com/apify/apify-mcp-server/commit/c6c7d41d95caca7c243ccb55c798f675eee8080b)) by [@vojtechj-apify](https://github.com/vojtechj-apify), closes [#833](https://github.com/apify/apify-mcp-server/issues/833)
- **docker:** Repair pnpm deploy and add build smoke test to CI ([#870](https://github.com/apify/apify-mcp-server/pull/870)) ([6ade7b8](https://github.com/apify/apify-mcp-server/commit/6ade7b8fd3f661e9bce503e527b645507eb3b63f)) by [@MQ37](https://github.com/MQ37)
- **ci:** Replace npx with pnpm dlx; lower node engine to 20 ([#871](https://github.com/apify/apify-mcp-server/pull/871)) ([6d63ae3](https://github.com/apify/apify-mcp-server/commit/6d63ae31f2df3639e4c82ea496c5adb1abad328e)) by [@MQ37](https://github.com/MQ37)
- **ci:** Switch pkg-pr-new to pnpm pack; restore Node 22 minimum ([#874](https://github.com/apify/apify-mcp-server/pull/874)) ([b28a65e](https://github.com/apify/apify-mcp-server/commit/b28a65e6a12b6fd3fe049ad5c01928ddfab42a95)) by [@MQ37](https://github.com/MQ37)
- **ci:** Swap npm show for pnpm view in before-beta-release script ([#877](https://github.com/apify/apify-mcp-server/pull/877)) ([48dee51](https://github.com/apify/apify-mcp-server/commit/48dee5114ddd88afaf4ffb726e10afd3f5d79791)) by [@MQ37](https://github.com/MQ37)
- Merge dataset item schemas across heterogeneous shapes ([#854](https://github.com/apify/apify-mcp-server/pull/854)) ([f2691c0](https://github.com/apify/apify-mcp-server/commit/f2691c09510fb2cf485731f322a23265fb2ee7df)) by [@MQ37](https://github.com/MQ37)


## [0.10.6](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.6) (2026-05-19)

### 🐛 Bug Fixes

- **ci:** Migrate bump_dependency_in_internal_repo job to pnpm ([#867](https://github.com/apify/apify-mcp-server/pull/867)) ([bae8fa7](https://github.com/apify/apify-mcp-server/commit/bae8fa7050ad875b27782db2bd22e9e54dbef9cf)) by [@MQ37](https://github.com/MQ37)


## [0.10.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.5) (2026-05-19)

### 🚀 Features

- Auto-inject storage and abort tools alongside actor tools ([#814](https://github.com/apify/apify-mcp-server/pull/814)) ([a553999](https://github.com/apify/apify-mcp-server/commit/a5539996b5ad450c780c139084f8ec927897fc39)) by [@jirispilka](https://github.com/jirispilka), closes [#813](https://github.com/apify/apify-mcp-server/issues/813)
- Add task status notifications for long-running tools ([#818](https://github.com/apify/apify-mcp-server/pull/818)) ([7b984bc](https://github.com/apify/apify-mcp-server/commit/7b984bc5be961a6f6c1645c5d784336fdd7e55d2)) by [@jirispilka](https://github.com/jirispilka), closes [#816](https://github.com/apify/apify-mcp-server/issues/816)
- Accept build, maxItems, maxTotalChargeUsd in callOptions ([#820](https://github.com/apify/apify-mcp-server/pull/820)) ([f772433](https://github.com/apify/apify-mcp-server/commit/f77243308422120015373838e0969e0563167ce1)) by [@jirispilka](https://github.com/jirispilka), closes [#815](https://github.com/apify/apify-mcp-server/issues/815)
- Add X-Apify-Request-Origin: MCP header to API requests ([#835](https://github.com/apify/apify-mcp-server/pull/835)) ([3068106](https://github.com/apify/apify-mcp-server/commit/30681066bb6b849790d01b74d7baa1e0bb28034f)) by [@RobertCrupa](https://github.com/RobertCrupa), closes [#832](https://github.com/apify/apify-mcp-server/issues/832)
- Remove widget meta from actor tools and add corresponding test ([#845](https://github.com/apify/apify-mcp-server/pull/845)) ([a40befa](https://github.com/apify/apify-mcp-server/commit/a40befa858995d1dfbf0c7be76a1794b1ea8f43d)) by [@jirispilka](https://github.com/jirispilka)
- Modify get-actor-run - add waitSec and progress ([#823](https://github.com/apify/apify-mcp-server/pull/823)) ([54881ba](https://github.com/apify/apify-mcp-server/commit/54881bafaebf1a4ee956c3ce6c210fcedaeb43a2)) by [@jirispilka](https://github.com/jirispilka), closes [#822](https://github.com/apify/apify-mcp-server/issues/822)
- Track tool response size in telemetry ([#864](https://github.com/apify/apify-mcp-server/pull/864)) ([78a9654](https://github.com/apify/apify-mcp-server/commit/78a9654f04a2393a5d92d6a60436971db20ee379)) by [@MQ37](https://github.com/MQ37), closes [#838](https://github.com/apify/apify-mcp-server/issues/838)

### 🐛 Bug Fixes

- Use long commit SHA in release workflow [internal] ([#850](https://github.com/apify/apify-mcp-server/pull/850)) ([1c8388e](https://github.com/apify/apify-mcp-server/commit/1c8388e4f2756d825598401135e3dc3c8e858735)) by [@fnesveda](https://github.com/fnesveda)
- Stabilise flaky rag-web-browser integration tests ([#863](https://github.com/apify/apify-mcp-server/pull/863)) ([291b0e5](https://github.com/apify/apify-mcp-server/commit/291b0e5782853198962ee2b4df4760a6d60676fb)) by [@MQ37](https://github.com/MQ37)
- Include mcpTools in fetch-actor-details structured content ([#858](https://github.com/apify/apify-mcp-server/pull/858)) ([fdb4a6b](https://github.com/apify/apify-mcp-server/commit/fdb4a6baefa40e2db9e2a3d4c7303b16ad817769)) by [@RobertCrupa](https://github.com/RobertCrupa)


## [0.10.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.4) (2026-05-13)

### 🐛 Bug Fixes

- Abort in-flight tool handler on tasks&#x2F;cancel (#763) ([#812](https://github.com/apify/apify-mcp-server/pull/812)) ([49af512](https://github.com/apify/apify-mcp-server/commit/49af512a384f25ade5945d9af9a0e6efcd03dc0e)) by [@jirispilka](https://github.com/jirispilka), closes [#763](https://github.com/apify/apify-mcp-server/issues/763)
- SoftFail noisy &#x27;Not Acceptable&#x27; Accept-header errors from SDK ([#837](https://github.com/apify/apify-mcp-server/pull/837)) ([8e00778](https://github.com/apify/apify-mcp-server/commit/8e0077846af81d1c0859e82ff89167168803341a)) by [@MQ37](https://github.com/MQ37)


## [0.10.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.3) (2026-05-12)

### 🚀 Features

- Add &quot;Add to Kiro&quot; MCP badge to README ([#759](https://github.com/apify/apify-mcp-server/pull/759)) ([dc14792](https://github.com/apify/apify-mcp-server/commit/dc14792caf40eb94f927db2eacd991cc54ec5856)) by [@chrisbonifacio](https://github.com/chrisbonifacio)
- Surface compact input schema on search-actors results ([#737](https://github.com/apify/apify-mcp-server/pull/737)) ([3033222](https://github.com/apify/apify-mcp-server/commit/3033222f384b4c6aca38da22ad8e5cb95da814d0)) by [@MQ37](https://github.com/MQ37), closes [#791](https://github.com/apify/apify-mcp-server/issues/791)
- Enable MCP Apps auto-detection from client capabilities ([#827](https://github.com/apify/apify-mcp-server/pull/827)) ([87a4d02](https://github.com/apify/apify-mcp-server/commit/87a4d020fe51da1489befc88a7da012a4365b96e)) by [@jirispilka](https://github.com/jirispilka), closes [#771](https://github.com/apify/apify-mcp-server/issues/771)

### 🐛 Bug Fixes

- **tools:** Omit undefined limit from get-dataset-items output ([#811](https://github.com/apify/apify-mcp-server/pull/811)) ([f8f84d0](https://github.com/apify/apify-mcp-server/commit/f8f84d06b9dd977c9517bb18d131258af4ae857b)) by [@mvanhorn](https://github.com/mvanhorn), closes [#731](https://github.com/apify/apify-mcp-server/issues/731)


## [0.10.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.2) (2026-05-11)

### 🚀 Features

- Add switch to enable&#x2F;disable auto-mode ([#800](https://github.com/apify/apify-mcp-server/pull/800)) ([97675dc](https://github.com/apify/apify-mcp-server/commit/97675dc622dde2af846b3793786566b7afef75c1)) by [@jirispilka](https://github.com/jirispilka)


## [0.10.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.1) (2026-05-06)

### 🐛 Bug Fixes

- Handle SSE controller closed state in error logging ([#795](https://github.com/apify/apify-mcp-server/pull/795)) ([4031a79](https://github.com/apify/apify-mcp-server/commit/4031a7921dd4160ca9a042ffa675da99fcf9dc2a)) by [@jirispilka](https://github.com/jirispilka), closes [#793](https://github.com/apify/apify-mcp-server/issues/793)
- Remove `_meta.ui.domain` from widget configuration ([#799](https://github.com/apify/apify-mcp-server/pull/799)) ([d912bdf](https://github.com/apify/apify-mcp-server/commit/d912bdf0dfebccef588210d798c04f761f62370c)) by [@jirispilka](https://github.com/jirispilka)
- Open Actor card link via app.openLink ([#796](https://github.com/apify/apify-mcp-server/pull/796)) ([e58ee79](https://github.com/apify/apify-mcp-server/commit/e58ee79e581f33406d09a0e9942c65a4b848b926)) by [@jirispilka](https://github.com/jirispilka)


## [0.10.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.10.0) (2026-05-05)

### 🐛 Bug Fixes

- [**breaking**] Namespace _meta usage fields under com.apify&#x2F;ActorRun ([#775](https://github.com/apify/apify-mcp-server/pull/775)) ([2be272d](https://github.com/apify/apify-mcp-server/commit/2be272d1603bd93b3c8fad24fb2a13522e6a2a02)) by [@jirispilka](https://github.com/jirispilka), closes [#703](https://github.com/apify/apify-mcp-server/issues/703)
- Report initial status and terminal status message (if saved) ([#780](https://github.com/apify/apify-mcp-server/pull/780)) ([0e41bb9](https://github.com/apify/apify-mcp-server/commit/0e41bb9ed9c5ccc589c4f08a9c579fd1da94f45c)) by [@jirispilka](https://github.com/jirispilka)
- Handle full permission approval errors in actor calls ([#779](https://github.com/apify/apify-mcp-server/pull/779)) ([780eb37](https://github.com/apify/apify-mcp-server/commit/780eb378a8f0f783edc95240cf6843177eb75cf8)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.22](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.22) (2026-05-04)

### 🐛 Bug Fixes

- Handling for SSE stream conflicts and client disconnects ([#787](https://github.com/apify/apify-mcp-server/pull/787)) ([f0c5bc8](https://github.com/apify/apify-mcp-server/commit/f0c5bc8c2ffea8c06a35d6b3a82f407ae334ffa4)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.21](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.21) (2026-05-04)

### 🚀 Features

- Split fetch-actor-details into data + -widget tools ([#722](https://github.com/apify/apify-mcp-server/pull/722)) ([1a455a5](https://github.com/apify/apify-mcp-server/commit/1a455a58d761f4c7939bb010934b41321e43fccc)) by [@jirispilka](https://github.com/jirispilka), closes [#716](https://github.com/apify/apify-mcp-server/issues/716)
- Split search-actors into data + -widget tools ([#723](https://github.com/apify/apify-mcp-server/pull/723)) ([fad46a9](https://github.com/apify/apify-mcp-server/commit/fad46a9c8977428f7e5900adafb6927f33b8af1f)) by [@jirispilka](https://github.com/jirispilka), closes [#717](https://github.com/apify/apify-mcp-server/issues/717)
- Split call-actor into data + -widget tools ([#724](https://github.com/apify/apify-mcp-server/pull/724)) ([92870a6](https://github.com/apify/apify-mcp-server/commit/92870a67614f3d17cdf577931215d655a534f58e)) by [@jirispilka](https://github.com/jirispilka), closes [#718](https://github.com/apify/apify-mcp-server/issues/718)
- Split get-actor-run into data + -widget tools ([#734](https://github.com/apify/apify-mcp-server/pull/734)) ([8dd6d32](https://github.com/apify/apify-mcp-server/commit/8dd6d3240eccc707b95c57132c873deb469a0589)) by [@jirispilka](https://github.com/jirispilka), closes [#719](https://github.com/apify/apify-mcp-server/issues/719)

### 🐛 Bug Fixes

- Widget pairing: move from category-based to base-tool-based ([#767](https://github.com/apify/apify-mcp-server/pull/767)) ([36b5923](https://github.com/apify/apify-mcp-server/commit/36b5923b111c1bff05b9d5eb4727b76a70961a84)) by [@jirispilka](https://github.com/jirispilka)
- Replace custom `toBoolean` with `parseBooleanOrNull` ([#772](https://github.com/apify/apify-mcp-server/pull/772)) ([a8e6dc9](https://github.com/apify/apify-mcp-server/commit/a8e6dc923fa109c7e9bb0cf0944c3284576edc3f)) by [@jirispilka](https://github.com/jirispilka)
- Strip leading whitespace from search-actors text output ([#760](https://github.com/apify/apify-mcp-server/pull/760)) ([b8c7ddb](https://github.com/apify/apify-mcp-server/commit/b8c7ddb8ad3d2e0e974828d1ab907cf817c04b4e)) by [@jirispilka](https://github.com/jirispilka), closes [#740](https://github.com/apify/apify-mcp-server/issues/740)
- Refine usage guidelines for actor run tools and clarify handling of widgets ([#774](https://github.com/apify/apify-mcp-server/pull/774)) ([400bcad](https://github.com/apify/apify-mcp-server/commit/400bcad5c8c7b4ed311a915a82a5700d8eb9fd47)) by [@jirispilka](https://github.com/jirispilka)
- Validate fetch-apify-docs URL by hostname, not prefix ([#781](https://github.com/apify/apify-mcp-server/pull/781)) ([e39bdee](https://github.com/apify/apify-mcp-server/commit/e39bdee530da1db0b3b3d3713558b33c9608e629)) by [@MQ37](https://github.com/MQ37)
- Stop sending request headers to Sentry ([#782](https://github.com/apify/apify-mcp-server/pull/782)) ([8e437b5](https://github.com/apify/apify-mcp-server/commit/8e437b5cb00aa99be93dbf3247ea60c018449798)) by [@MQ37](https://github.com/MQ37)


## [0.9.20](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.20) (2026-04-27)

### 🚀 Features

- Add simplified pricing display for search-actors with user tier ([#695](https://github.com/apify/apify-mcp-server/pull/695)) ([d7288ba](https://github.com/apify/apify-mcp-server/commit/d7288ba5337fb4e50f5fb6d319e8c6f88d74e04f)) by [@jirispilka](https://github.com/jirispilka), closes [#578](https://github.com/apify/apify-mcp-server/issues/578)

### 🐛 Bug Fixes

- Add actor id data to actor info ([#687](https://github.com/apify/apify-mcp-server/pull/687)) ([b568b33](https://github.com/apify/apify-mcp-server/commit/b568b33efbe2593b5083183299762b3ef17fa4ad)) by [@baldasseva](https://github.com/baldasseva)
- Fill unit-test gaps for MCP task functionality ([#688](https://github.com/apify/apify-mcp-server/pull/688)) ([3899fa7](https://github.com/apify/apify-mcp-server/commit/3899fa7e647a939bbe9fa27b6a525f214e4df90e)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.19](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.19) (2026-04-16)

### 🐛 Bug Fixes

- **#637:** Required fields dropped from tools&#x2F;list for all Actors ([#676](https://github.com/apify/apify-mcp-server/pull/676)) ([02c4600](https://github.com/apify/apify-mcp-server/commit/02c46002a2084783ba5688f1384c8422c1848cc4)) by [@jirispilka](https://github.com/jirispilka), closes [#637](https://github.com/apify/apify-mcp-server/issues/637)
- Log task-not-found as softFail instead of error ([#678](https://github.com/apify/apify-mcp-server/pull/678)) ([47a92dc](https://github.com/apify/apify-mcp-server/commit/47a92dc17616e33dd0913c4723e2eaf7967a2ba4)) by [@jirispilka](https://github.com/jirispilka)
- Log MCP client errors and disconnects as softFail ([#679](https://github.com/apify/apify-mcp-server/pull/679)) ([6ee1759](https://github.com/apify/apify-mcp-server/commit/6ee1759731637da5d9d2ae5ce02759f408d716db)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.18](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.18) (2026-04-14)

### 🚀 Features

- **ui:** Improve ui widgets bundle size [internal] ([#642](https://github.com/apify/apify-mcp-server/pull/642)) ([4bd6652](https://github.com/apify/apify-mcp-server/commit/4bd66524efc2795297bafd291aaccd810174bf44)) by [@baldasseva](https://github.com/baldasseva), closes [#26553](https://github.com/apify/apify-mcp-server/issues/26553)
- Normalize actor IDs before API lookup, unify tool call telemetry ([#633](https://github.com/apify/apify-mcp-server/pull/633)) ([a03c1f4](https://github.com/apify/apify-mcp-server/commit/a03c1f470cbd3d35d7ad0614d409304b19762e45)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Update model to gpt-5.4, fix filename, remove flaky test case ([#664](https://github.com/apify/apify-mcp-server/pull/664)) ([1e6b7f4](https://github.com/apify/apify-mcp-server/commit/1e6b7f41e2c45a7801e64475d1b8a5e93057163f)) by [@jirispilka](https://github.com/jirispilka)
- Sanitize all env values in evals to prevent ERR_INVALID_CHAR ([#665](https://github.com/apify/apify-mcp-server/pull/665)) ([9f0b9d9](https://github.com/apify/apify-mcp-server/commit/9f0b9d9d07a68999a26f3ed2e439fac47a872863)) by [@jirispilka](https://github.com/jirispilka)
- Actor run cancellation handling and add tests for abort scenarios ([#662](https://github.com/apify/apify-mcp-server/pull/662)) ([acedbf5](https://github.com/apify/apify-mcp-server/commit/acedbf59b374a1243bb31d2930ebac8403b7c47e)) by [@jirispilka](https://github.com/jirispilka)
- DNS rebinding protection for dev server ([#653](https://github.com/apify/apify-mcp-server/pull/653)) ([9781b45](https://github.com/apify/apify-mcp-server/commit/9781b450a53c96e0df49f463881253507502f195)) by [@jirispilka](https://github.com/jirispilka)
- Fix error in the validation pipeline ([#669](https://github.com/apify/apify-mcp-server/pull/669)) ([b844f31](https://github.com/apify/apify-mcp-server/commit/b844f31f4ccbae1c53c98d2441a95c1e65799230)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.17](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.17) (2026-04-08)

### 🚀 Features

- Remove Actor deployment files and simplify to HTTP server ([#613](https://github.com/apify/apify-mcp-server/pull/613)) ([4feb11f](https://github.com/apify/apify-mcp-server/commit/4feb11f0b956f800498f45a3ed28df62b9d85bdb)) by [@jirispilka](https://github.com/jirispilka)
- Add failure diagnostics to tool-call telemetry ([#631](https://github.com/apify/apify-mcp-server/pull/631)) ([4699b28](https://github.com/apify/apify-mcp-server/commit/4699b28b6ab97e888d71d74c96dbc6512648c02e)) by [@jirispilka](https://github.com/jirispilka), closes [#630](https://github.com/apify/apify-mcp-server/issues/630)

### 🐛 Bug Fixes

- Inline Node.js version guard and drop checkNodeVersion script ([#632](https://github.com/apify/apify-mcp-server/pull/632)) ([d0fb682](https://github.com/apify/apify-mcp-server/commit/d0fb6821613ae061911d3f3156f39bac4a591db1)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.16](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.16) (2026-03-28)

### 🚀 Features

- Adopt dedent for multiline tool descriptions ([#609](https://github.com/apify/apify-mcp-server/pull/609)) ([f1f6a90](https://github.com/apify/apify-mcp-server/commit/f1f6a90ec7ccae3d7ec617a9a7c23a4956907359)) by [@jirispilka](https://github.com/jirispilka), closes [#197](https://github.com/apify/apify-mcp-server/issues/197), [#574](https://github.com/apify/apify-mcp-server/issues/574)
- Rename actor tool names to {username}--{actor-name} format ([#593](https://github.com/apify/apify-mcp-server/pull/593)) ([6e003ec](https://github.com/apify/apify-mcp-server/commit/6e003ec041214fe8b5fdd1129a65ef5b16527c01)) by [@Copilot](https://github.com/Copilot), closes [#588](https://github.com/apify/apify-mcp-server/issues/588)
- Introduce PaymentProvider interface and migrate Skyfire to provider pattern, add x402 payment provider ([#590](https://github.com/apify/apify-mcp-server/pull/590)) ([0aa3de1](https://github.com/apify/apify-mcp-server/commit/0aa3de19b77e6cf0da83de10d43bb1f725b1403c)) by [@MQ37](https://github.com/MQ37), closes [#150](https://github.com/apify/apify-mcp-server/issues/150)

### 🐛 Bug Fixes

- Read server version from package.json instead of hardcoded constant ([#600](https://github.com/apify/apify-mcp-server/pull/600)) ([0abad83](https://github.com/apify/apify-mcp-server/commit/0abad8395765328e3d8514482ec1e3de61049aa1)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.15](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.15) (2026-03-26)

### 🐛 Bug Fixes

- Reorder search-actors params by importance: keywords first ([#610](https://github.com/apify/apify-mcp-server/pull/610)) ([7b7130c](https://github.com/apify/apify-mcp-server/commit/7b7130cc71d1206dbd51504c17ee6a4104a23f5e)) by [@MQ37](https://github.com/MQ37)
- Remove console.error ([#611](https://github.com/apify/apify-mcp-server/pull/611)) ([31c5736](https://github.com/apify/apify-mcp-server/commit/31c57367bdab88d10f77994d620109726d4f3a6c)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.14](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.14) (2026-03-26)

### 🐛 Bug Fixes

- Update MCPB build process and manifest configuration ([#597](https://github.com/apify/apify-mcp-server/pull/597)) ([25fa8a2](https://github.com/apify/apify-mcp-server/commit/25fa8a2a9499a5a7a6a627f2f29a44cd4d6565b0)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.13](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.13) (2026-03-23)

### 🚀 Features

- Fetch docs as markdown directly and prefer platform docs over Academy ([#575](https://github.com/apify/apify-mcp-server/pull/575)) ([6e5e23b](https://github.com/apify/apify-mcp-server/commit/6e5e23b3bd93519d23418d54c663bc10c157c8e8)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Strip Zod-defaulted fields from required in tools&#x2F;list response ([#576](https://github.com/apify/apify-mcp-server/pull/576)) ([7a75815](https://github.com/apify/apify-mcp-server/commit/7a758156aecf9b9420a6d4e09cb54863c9de9513)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.12](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.12) (2026-03-20)

### 🚀 Features

- Propagate task statusMessage to tasks&#x2F;get and tasks&#x2F;list ([#556](https://github.com/apify/apify-mcp-server/pull/556)) ([73d6465](https://github.com/apify/apify-mcp-server/commit/73d6465960022ca65c7113c45bac906de175ba52)) by [@MQ37](https://github.com/MQ37), closes [#555](https://github.com/apify/apify-mcp-server/issues/555)

### 🐛 Bug Fixes

- Drop Node.js requirement from 22 to 18 and remove cheerio dependency ([#572](https://github.com/apify/apify-mcp-server/pull/572)) ([80d66f3](https://github.com/apify/apify-mcp-server/commit/80d66f3ec09a1cdee063f3d8821d6cd37cc76f17)) by [@jirispilka](https://github.com/jirispilka)
- Show error state in ActorRun widget instead of loading ([#571](https://github.com/apify/apify-mcp-server/pull/571)) ([9edfa8f](https://github.com/apify/apify-mcp-server/commit/9edfa8f3ff2401fc5a31daa1ae7af53c1c7b1fd7)) by [@jirispilka](https://github.com/jirispilka)
- Rename itemCount to totalItemCount and add previewItemCount in dataset structures. Return total number correctly. ([#566](https://github.com/apify/apify-mcp-server/pull/566)) ([97c490a](https://github.com/apify/apify-mcp-server/commit/97c490ac64cb8e433c587feb3f9dd816adea8ea2)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.11](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.11) (2026-03-13)

### 🐛 Bug Fixes

- Update README and CHANGELOG for consistency and clarity ([#557](https://github.com/apify/apify-mcp-server/pull/557)) ([0d33d2c](https://github.com/apify/apify-mcp-server/commit/0d33d2cbcb462473d91498645bc105155622d325)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.10](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.10) (2026-03-13)

### 🐛 Bug Fixes

- Fix CSP config for ChatGPT ([#552](https://github.com/apify/apify-mcp-server/pull/552)) ([1bac26a](https://github.com/apify/apify-mcp-server/commit/1bac26a13bde66135d54ef7f0fdad64a49747703)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.9](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.9) (2026-03-12)

### 🚀 Features

- Explicitly set destructiveHint to false ([#549](https://github.com/apify/apify-mcp-server/pull/549)) ([a33956a](https://github.com/apify/apify-mcp-server/commit/a33956a62ed7c1a502746cba019eca5963687a0f)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.8](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.8) (2026-03-11)

### 🚀 Features

- Migrate widget metadata to MCP Apps standard ([#532](https://github.com/apify/apify-mcp-server/pull/532)) ([0d8276d](https://github.com/apify/apify-mcp-server/commit/0d8276d7c34e86d8587e734ccf2bc1af2ba6aa85)) by [@jirispilka](https://github.com/jirispilka), closes [#527](https://github.com/apify/apify-mcp-server/issues/527), [#533](https://github.com/apify/apify-mcp-server/issues/533)

### 🐛 Bug Fixes

- Move streamable HTTP transport from &#x2F;mcp to root &#x2F; ([#529](https://github.com/apify/apify-mcp-server/pull/529)) ([6e408fd](https://github.com/apify/apify-mcp-server/commit/6e408fdb60b83ffc13aba260919084127e67eee8)) by [@Copilot](https://github.com/Copilot), closes [#528](https://github.com/apify/apify-mcp-server/issues/528)


## [0.9.7](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.7) (2026-03-04)

### 🐛 Bug Fixes

- Sanitize error logs to prevent incorrect log level in Mezmo ([#530](https://github.com/apify/apify-mcp-server/pull/530)) ([bfa41f9](https://github.com/apify/apify-mcp-server/commit/bfa41f999aa8315879dd772b2e867e6791ba07f5)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.6](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.6) (2026-03-03)

### 🐛 Bug Fixes

- Rename error field to errMessage in SSE connection log ([#524](https://github.com/apify/apify-mcp-server/pull/524)) ([2dc1a5e](https://github.com/apify/apify-mcp-server/commit/2dc1a5e0a02cedc0b47cc89e8b7f70129afab315)) by [@jirispilka](https://github.com/jirispilka)
- **web:** Add widget metadata to Actor tools ([#523](https://github.com/apify/apify-mcp-server/pull/523)) ([4c65b68](https://github.com/apify/apify-mcp-server/commit/4c65b6816ddf6064582af54733d635bcc5444543)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.5) (2026-03-02)

### 🐛 Bug Fixes

- **web:** Link and font size adjustments ([#498](https://github.com/apify/apify-mcp-server/pull/498)) ([45da302](https://github.com/apify/apify-mcp-server/commit/45da3028bbc4c256bb8a6c4762085185ff0eccae)) by [@jmikitova](https://github.com/jmikitova), closes [#488](https://github.com/apify/apify-mcp-server/issues/488)


## [0.9.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.4) (2026-03-02)

### 🐛 Bug Fixes

- Actor run show number of fields for nested objects ([#519](https://github.com/apify/apify-mcp-server/pull/519)) ([c639d7d](https://github.com/apify/apify-mcp-server/commit/c639d7ddbd5e6a091acd5b5c03bdd0e9c7a05dde)) by [@katacek](https://github.com/katacek)


## [0.9.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.3) (2026-03-02)

### 🚀 Features

- Allow fetch-actor-details tool without authentication ([#496](https://github.com/apify/apify-mcp-server/pull/496)) ([f9292fb](https://github.com/apify/apify-mcp-server/commit/f9292fb5ef827a8f6a13327c8fd12464098ac145)) by [@Jkuzz](https://github.com/Jkuzz)
- **web:** Change web dev server port [internal] ([#508](https://github.com/apify/apify-mcp-server/pull/508)) ([4a91711](https://github.com/apify/apify-mcp-server/commit/4a91711fda1d0b59c8281df8d37ae851d5bbf83e)) by [@baldasseva](https://github.com/baldasseva)

### 🐛 Bug Fixes

- Update readme return behavior in `fetch-actor-details` tool documentation. ([#495](https://github.com/apify/apify-mcp-server/pull/495)) ([be7dd06](https://github.com/apify/apify-mcp-server/commit/be7dd06dc5409556339debe5732022c1769b8d95)) by [@jirispilka](https://github.com/jirispilka)
- Clarify Skyfire PAY token format in documentation ([#492](https://github.com/apify/apify-mcp-server/pull/492)) ([7abb0e3](https://github.com/apify/apify-mcp-server/commit/7abb0e38edcd055e448f7d142b5e198e332411e9)) by [@MQ37](https://github.com/MQ37)
- Use USD cost from toolResponseMetadata instead of computeUnits ([#493](https://github.com/apify/apify-mcp-server/pull/493)) ([9791792](https://github.com/apify/apify-mcp-server/commit/9791792000fbdd07de54bbb3f985d7bbd281cc7c)) by [@MQ37](https://github.com/MQ37)
- Return only 5 results instead of 10, clamLines in search-actor ([#500](https://github.com/apify/apify-mcp-server/pull/500)) ([9ffe117](https://github.com/apify/apify-mcp-server/commit/9ffe1171a85dea83d07b78e0b42f12b29fbb81da)) by [@jirispilka](https://github.com/jirispilka)
- Update ActorCard and ActorSearch components for consistent styling ([#505](https://github.com/apify/apify-mcp-server/pull/505)) ([b6ee8a7](https://github.com/apify/apify-mcp-server/commit/b6ee8a777f06b8c271b967d74d6593c4a73771b9)) by [@jirispilka](https://github.com/jirispilka)
- **web:** Capitalize Actor in loading text per style guide ([#503](https://github.com/apify/apify-mcp-server/pull/503)) ([d7ec2b2](https://github.com/apify/apify-mcp-server/commit/d7ec2b2417b687158fc554e98a7b6409859b6ba5)) by [@jirispilka](https://github.com/jirispilka)
- Simplify AGENTS.md by moving coding standards to CONTRIBUTING.md  ([#504](https://github.com/apify/apify-mcp-server/pull/504)) ([0fc4d96](https://github.com/apify/apify-mcp-server/commit/0fc4d9672045cccd57583481f435bc7ae46fdbdf)) by [@jirispilka](https://github.com/jirispilka)
- **ci:** Convert before-beta-release script to ESM ([#512](https://github.com/apify/apify-mcp-server/pull/512)) ([4723327](https://github.com/apify/apify-mcp-server/commit/4723327066bbb0fe1d708379edcf1c9a3a269c1e)) by [@janbuchar](https://github.com/janbuchar)
- **ci:** Fix conversion of before-beta-release script to ESM ([#514](https://github.com/apify/apify-mcp-server/pull/514)) ([5987059](https://github.com/apify/apify-mcp-server/commit/5987059947fbfcfe9c9e1998e5b7fffff51a5780)) by [@janbuchar](https://github.com/janbuchar)
- **ci:** Add missing npm install ([#515](https://github.com/apify/apify-mcp-server/pull/515)) ([73579a9](https://github.com/apify/apify-mcp-server/commit/73579a9a02adc7e9e553356c91f8042af15bbf3f)) by [@janbuchar](https://github.com/janbuchar)
- Improve CLAUDE.md by removing redundant dev info already in DEVELOPMENT.md and adding reference to DESIGN_SYSTEM_AGENT_INSTRUCTIONS.md ([#513](https://github.com/apify/apify-mcp-server/pull/513)) ([dca9492](https://github.com/apify/apify-mcp-server/commit/dca94929758aa689758e17406801b8e021485a6f)) by [@jirispilka](https://github.com/jirispilka)


## [0.9.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.2) (2026-02-24)

### 🐛 Bug Fixes

- Soft-fail MCP server connection errors instead of throwing ([#485](https://github.com/apify/apify-mcp-server/pull/485)) ([06280fb](https://github.com/apify/apify-mcp-server/commit/06280fbb80af909199162fe68fd92b3b75a1f7cb)) by [@MQ37](https://github.com/MQ37), closes [#475](https://github.com/apify/apify-mcp-server/issues/475)


## [0.9.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.1) (2026-02-18)

### 🐛 Bug Fixes

- **web:** Prevent mock data from overwriting real widget data in production ([#464](https://github.com/apify/apify-mcp-server/pull/464)) ([57c152e](https://github.com/apify/apify-mcp-server/commit/57c152e1e98bd774cde3bde25979836c42567e40)) by [@MQ37](https://github.com/MQ37)


## [0.9.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.9.0) (2026-02-18)

### 🚀 Features

- **web:** Widget and actor run status redesign ([#429](https://github.com/apify/apify-mcp-server/pull/429)) ([056dded](https://github.com/apify/apify-mcp-server/commit/056dded1a0af47c1fc81b9fc700605a337730b70)) by [@katacek](https://github.com/katacek)

### 🐛 Bug Fixes

- **ci:** Pass explicit token to git-cliff-release action ([#463](https://github.com/apify/apify-mcp-server/pull/463)) ([1b2d7c8](https://github.com/apify/apify-mcp-server/commit/1b2d7c86dd39dc79a83b042454ebaedeb4560279)) by [@MQ37](https://github.com/MQ37)


## [0.8.6](https://github.com/apify/apify-mcp-server/releases/tag/v0.8.6) (2026-02-17)

### 🚀 Features

- **widgets:** Redesign actor detail widget ([6d5c080](https://github.com/apify/apify-mcp-server/commit/6d5c08007dda1e61742ce8fe82aec458414316ca)) by [@jmikitova](https://github.com/jmikitova)
- Include actor cards in widget text output for LLM context ([9d6d9a2](https://github.com/apify/apify-mcp-server/commit/9d6d9a20c952698a3ea3bc20936950240607dee5)) by [@MQ37](https://github.com/MQ37)
- Expose Apify run costs in MCP response _meta ([#428](https://github.com/apify/apify-mcp-server/pull/428)) ([874775a](https://github.com/apify/apify-mcp-server/commit/874775a4041e87d59d23a511ab45c4135f1feff0)) by [@shreyansh073](https://github.com/shreyansh073)
- **widgets:** Redesign actor search and actor detail ([#430](https://github.com/apify/apify-mcp-server/pull/430)) ([825ec42](https://github.com/apify/apify-mcp-server/commit/825ec42af3bd1b4f29b00925d277eb8a6632f4ba)) by [@jmikitova](https://github.com/jmikitova)

### 🐛 Bug Fixes

- Refactor imports from ui library ([42ac3f3](https://github.com/apify/apify-mcp-server/commit/42ac3f3cfcf6ee82ca207dc599899c1744372dc8)) by [@jmikitova](https://github.com/jmikitova)
- Refactor usage metadata and expose run costs in MCP response ([#456](https://github.com/apify/apify-mcp-server/pull/456)) ([b25d639](https://github.com/apify/apify-mcp-server/commit/b25d639f19b8d74880ba00a2074fa7223dc187b0)) by [@jirispilka](https://github.com/jirispilka)
- Use readmeSummary instead of full readme to avoid context bloat ([#454](https://github.com/apify/apify-mcp-server/pull/454)) ([87b7c92](https://github.com/apify/apify-mcp-server/commit/87b7c92083a4aa63eb06e7c971d0c9644c84c893)) by [@janbuchar](https://github.com/janbuchar), closes [#422](https://github.com/apify/apify-mcp-server/issues/422)
- Improve store search for actor pictureUrl by using name-only query ([#459](https://github.com/apify/apify-mcp-server/pull/459)) ([f749b1b](https://github.com/apify/apify-mcp-server/commit/f749b1bdbe7c532ebf14dc0b2306e807c5e9b427)) by [@MQ37](https://github.com/MQ37)
- Integration-tests ([#458](https://github.com/apify/apify-mcp-server/pull/458)) ([1bec912](https://github.com/apify/apify-mcp-server/commit/1bec91291692d47891bbe77bead759de32af3543)) by [@jirispilka](https://github.com/jirispilka)
- Add Sentry session tracking for crash-free rate metrics ([#460](https://github.com/apify/apify-mcp-server/pull/460)) ([0a03da5](https://github.com/apify/apify-mcp-server/commit/0a03da54c1a8abd096468c4078564ef76fc9bef2)) by [@MQ37](https://github.com/MQ37)
- Improve workflow evals and tool instructions for search and call-actor ([#462](https://github.com/apify/apify-mcp-server/pull/462)) ([bd1c06c](https://github.com/apify/apify-mcp-server/commit/bd1c06c3374f16999671f03e2173ce7aee4650ce)) by [@MQ37](https://github.com/MQ37)


## [0.8.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.8.4) (2026-02-11)

### 🚀 Features

- **agents:** Add mcp config and instructions for design system ([6c0184e](https://github.com/apify/apify-mcp-server/commit/6c0184efcf8f30558e8e8600582f0ac91768dc67)) by [@jmikitova](https://github.com/jmikitova)
- **vibe-code:** Add mcp config and docs for design system usage ([#423](https://github.com/apify/apify-mcp-server/pull/423)) ([beb2893](https://github.com/apify/apify-mcp-server/commit/beb2893c32a5ba7a399331261ee8a0942b9de446)) by [@jmikitova](https://github.com/jmikitova)
- **stdio:** Allow unauthenticated access for public tools ([#421](https://github.com/apify/apify-mcp-server/pull/421)) ([64a4ed5](https://github.com/apify/apify-mcp-server/commit/64a4ed5cd289855cde24680d4c3abd033b39c73f)) by [@muhammetakkurtt](https://github.com/muhammetakkurtt)
- Reorganize tool categories by typical workflow order ([#425](https://github.com/apify/apify-mcp-server/pull/425)) ([4cfcc36](https://github.com/apify/apify-mcp-server/commit/4cfcc3612bef946177d8a32161fad3c203d2fd21)) by [@jirispilka](https://github.com/jirispilka)
- Add ActorStore interface for enriching direct Actor tool outputSchema ([#449](https://github.com/apify/apify-mcp-server/pull/449)) ([705f5da](https://github.com/apify/apify-mcp-server/commit/705f5da7a89ea5b1bac651c7fc063c5fae66c1fb)) by [@MQ37](https://github.com/MQ37)
- **stdio:** Add Sentry error tracking for stdio transport ([#452](https://github.com/apify/apify-mcp-server/pull/452)) ([a772ba4](https://github.com/apify/apify-mcp-server/commit/a772ba4f79ac048ee814a8ef840f953a3fcd0139)) by [@MQ37](https://github.com/MQ37)
- Add MCP server card (SEP-1649) ([#453](https://github.com/apify/apify-mcp-server/pull/453)) ([b299658](https://github.com/apify/apify-mcp-server/commit/b2996581b9b70fc813fb2401cf3adbe224fb0cc7)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Evals, add retry to Phoenix calls ([#426](https://github.com/apify/apify-mcp-server/pull/426)) ([792adf4](https://github.com/apify/apify-mcp-server/commit/792adf4ca5190a5a5bd146f5e8379db31179d16a)) by [@jirispilka](https://github.com/jirispilka)


## [0.8.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.8.3) (2026-01-30)

### 🐛 Bug Fixes

- Add unauthenticated access for search-actors ([#420](https://github.com/apify/apify-mcp-server/pull/420)) ([313101f](https://github.com/apify/apify-mcp-server/commit/313101f3748a90ddd6e45134419ded22e960d0f6)) by [@jirispilka](https://github.com/jirispilka)


## [0.8.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.8.2) (2026-01-30)

### 🐛 Bug Fixes

- Return empty object instead of undefined for outputSchema ([#419](https://github.com/apify/apify-mcp-server/pull/419)) ([dff7432](https://github.com/apify/apify-mcp-server/commit/dff7432aa5328e700cf2a83dd7dbf7f57e855404)) by [@MQ37](https://github.com/MQ37)


## [0.8.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.8.1) (2026-01-30)

### 🚀 Features

- Add internal tools for call-actor tool calls ([#398](https://github.com/apify/apify-mcp-server/pull/398)) ([e93c11b](https://github.com/apify/apify-mcp-server/commit/e93c11b6e739e0558e8ad3179367727ebc74b46c)) by [@jakcinmarina](https://github.com/jakcinmarina)
- Update npm scripts and documentation for build and start commands ([#412](https://github.com/apify/apify-mcp-server/pull/412)) ([37d5b0e](https://github.com/apify/apify-mcp-server/commit/37d5b0e88c912eb8936fa2084d351fd160ec594c)) by [@jirispilka](https://github.com/jirispilka), closes [#410](https://github.com/apify/apify-mcp-server/issues/410)
- Add hot reload to widgets [internal] ([#411](https://github.com/apify/apify-mcp-server/pull/411)) ([0ade868](https://github.com/apify/apify-mcp-server/commit/0ade868b97fe7ad08e2913885249d362317c8931)) by [@baldasseva](https://github.com/baldasseva)
- Add outputSchema option to fetch-actor-details tools ([#413](https://github.com/apify/apify-mcp-server/pull/413)) ([5d2035f](https://github.com/apify/apify-mcp-server/commit/5d2035f6f74cee568fb2b971e2a0d05e5d0288ae)) by [@MQ37](https://github.com/MQ37)
- Add structuredContent tool output with schema ([#415](https://github.com/apify/apify-mcp-server/pull/415)) ([f9512c4](https://github.com/apify/apify-mcp-server/commit/f9512c490827af195969eeedbd47129e8599fcf9)) by [@MQ37](https://github.com/MQ37)
- **widget:** Setup shared Apify libraries ([#414](https://github.com/apify/apify-mcp-server/pull/414)) ([69492c0](https://github.com/apify/apify-mcp-server/commit/69492c0f61b9971550f3072f972d7d2305b5f7a2)) by [@baldasseva](https://github.com/baldasseva)

### 🐛 Bug Fixes

- Return 404 instead of 400 for invalid MCP-Session-Id ([#400](https://github.com/apify/apify-mcp-server/pull/400)) ([fed5e02](https://github.com/apify/apify-mcp-server/commit/fed5e02c244e424935524b0538cf8c932ee5f103)) by [@MQ37](https://github.com/MQ37), closes [#378](https://github.com/apify/apify-mcp-server/issues/378)
- Replace parseBooleanFromString with shared utility from @apify&#x2F;utilities ([#401](https://github.com/apify/apify-mcp-server/pull/401)) ([f81b84f](https://github.com/apify/apify-mcp-server/commit/f81b84f3eb371d2253a16ea6f719d77ebaf73c5b)) by [@MQ37](https://github.com/MQ37), closes [#368](https://github.com/apify/apify-mcp-server/issues/368)
- Move development setup details to DEVELOPMENT.md and update related references ([#409](https://github.com/apify/apify-mcp-server/pull/409)) ([69942c8](https://github.com/apify/apify-mcp-server/commit/69942c8df27ed363ab499967b27e039452f0848c)) by [@jirispilka](https://github.com/jirispilka)
- Update type documentation and deprecate SSE transport in favor of Streamable HTTP ([#416](https://github.com/apify/apify-mcp-server/pull/416)) ([94fdac3](https://github.com/apify/apify-mcp-server/commit/94fdac3d9b61d17dda5bbd611d70b43068105189)) by [@jirispilka](https://github.com/jirispilka)
- Upgrade server.json schema to 2025-12-11 and remove deprecated status ([#418](https://github.com/apify/apify-mcp-server/pull/418)) ([990b0b2](https://github.com/apify/apify-mcp-server/commit/990b0b2607fabb9651519f5f54e063bdf82495fb)) by [@MQ37](https://github.com/MQ37)


## [0.7.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.7.4) (2026-01-21)

### 🚀 Features

- Declare types in AGENTS.md for better structure and clarity ([#396](https://github.com/apify/apify-mcp-server/pull/396)) ([0207f3e](https://github.com/apify/apify-mcp-server/commit/0207f3e7befd88673b8aca52dbdf7609364b0bf9)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Refactor resource handling to a dedicated resources dir ([#394](https://github.com/apify/apify-mcp-server/pull/394)) ([e69f74f](https://github.com/apify/apify-mcp-server/commit/e69f74f9baafc9f9fced1cf088b6b9027fa3261b)) by [@jirispilka](https://github.com/jirispilka)
- Skyfire parameter injection and missing tool registration ([#393](https://github.com/apify/apify-mcp-server/pull/393)) ([bc8aebd](https://github.com/apify/apify-mcp-server/commit/bc8aebdf43e6e6ff5f3b79953df4be2bc97be6fc)) by [@MQ37](https://github.com/MQ37)


## [0.7.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.7.1) (2026-01-15)


## [0.7.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.7.0) (2026-01-15)

### 🚀 Features

- Simplify call-actor tool and add long rung running task support, ([#387](https://github.com/apify/apify-mcp-server/pull/387)) ([6ddf074](https://github.com/apify/apify-mcp-server/commit/6ddf07471a40107a687071b68837979b451b687a)) by [@MQ37](https://github.com/MQ37), closes [#365](https://github.com/apify/apify-mcp-server/issues/365)
- Update AGENTS.md ([#388](https://github.com/apify/apify-mcp-server/pull/388)) ([2aa4994](https://github.com/apify/apify-mcp-server/commit/2aa4994068bed167dddf68984820ae5152c21cf3)) by [@jirispilka](https://github.com/jirispilka)
- Implement migration plan from low-level Server API to high-level McpServer API ([#386](https://github.com/apify/apify-mcp-server/pull/386)) ([d9cc6bf](https://github.com/apify/apify-mcp-server/commit/d9cc6bf9bb94c73e73c61f5fe5c6aa3cfffa8655)) by [@jirispilka](https://github.com/jirispilka)


## [0.6.8](https://github.com/apify/apify-mcp-server/releases/tag/v0.6.8) (2026-01-08)

### 🚀 Features

- **evals:** Add llm driven workflow evals with llm as a judge ([#383](https://github.com/apify/apify-mcp-server/pull/383)) ([4270b02](https://github.com/apify/apify-mcp-server/commit/4270b02ef49946ccaa9864370c67f25c86ed26ca)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Update @modelcontextprotocol&#x2F;sdk to version 1.25.1 in package.json and package-lock.json ([#384](https://github.com/apify/apify-mcp-server/pull/384)) ([d1f7dc7](https://github.com/apify/apify-mcp-server/commit/d1f7dc7a198f583b95e9094bb33d2af4064d2cc9)) by [@MQ37](https://github.com/MQ37)
- Update @modelcontextprotocol&#x2F;sdk to version 1.25.2 in package.json and package-lock.json ([#385](https://github.com/apify/apify-mcp-server/pull/385)) ([31c3bdd](https://github.com/apify/apify-mcp-server/commit/31c3bdd936a115e9fe0a4e9a87cbcd0046076fbc)) by [@MQ37](https://github.com/MQ37)


## [0.6.7](https://github.com/apify/apify-mcp-server/releases/tag/v0.6.7) (2026-01-06)

### 🐛 Bug Fixes

- Improve README for clarity and MCP clients info at the top ([#382](https://github.com/apify/apify-mcp-server/pull/382)) ([eaeb57b](https://github.com/apify/apify-mcp-server/commit/eaeb57b8a8a088dc75400a48fb8cc9d8e088fd08)) by [@jirispilka](https://github.com/jirispilka)


## [0.6.6](https://github.com/apify/apify-mcp-server/releases/tag/v0.6.6) (2026-01-05)

### 🚀 Features

- Add missing destructiveHint annotations to tools ([#380](https://github.com/apify/apify-mcp-server/pull/380)) ([fe796e1](https://github.com/apify/apify-mcp-server/commit/fe796e19edecda0d4544c54bb50f26d8c1a1551b)) by [@triepod-ai](https://github.com/triepod-ai)

### 🐛 Bug Fixes

- Migrate custom request parameters to _meta structure for SDK compatibility ([#379](https://github.com/apify/apify-mcp-server/pull/379)) ([6329c4c](https://github.com/apify/apify-mcp-server/commit/6329c4c03d737f6c2eb080fc7ce3a3b40ac10afa)) by [@MQ37](https://github.com/MQ37)
- Add idempotentHint annotations to various tools. For Actors, the destructiveHint is set to true as an Actor can perform any type of operation at Apify platform ([#381](https://github.com/apify/apify-mcp-server/pull/381)) ([c6a69e4](https://github.com/apify/apify-mcp-server/commit/c6a69e433b8ccce4fd6cb1522470f367b6b748fa)) by [@jirispilka](https://github.com/jirispilka)


## [0.6.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.6.5) (2025-12-22)

### 🐛 Bug Fixes

- Temporarily disable MCP Session ID error handling to resolve stdio transport issues ([#373](https://github.com/apify/apify-mcp-server/pull/373)) ([bad1163](https://github.com/apify/apify-mcp-server/commit/bad116323c118f819f51d2b38aff2f2401bc5940)) by [@MQ37](https://github.com/MQ37)


## [0.6.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.6.4) (2025-12-22)

### 🚀 Features

- Enhance documentation tools with Crawlee support ([#369](https://github.com/apify/apify-mcp-server/pull/369)) ([a3b34c0](https://github.com/apify/apify-mcp-server/commit/a3b34c077799a0c47991ab7db90f85938011905a)) by [@MQ37](https://github.com/MQ37), closes [#366](https://github.com/apify/apify-mcp-server/issues/366)

### 🐛 Bug Fixes

- Update actor definition handling to include full metadata and improve MCP server identification ([#372](https://github.com/apify/apify-mcp-server/pull/372)) ([37ab8cb](https://github.com/apify/apify-mcp-server/commit/37ab8cb7fae23b3340a089539243c95639d6dc6a)) by [@MQ37](https://github.com/MQ37)


## [0.6.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.6.3) (2025-12-19)

### 🚀 Features

- Add icons for Actor tools ([#361](https://github.com/apify/apify-mcp-server/pull/361)) ([c82a14e](https://github.com/apify/apify-mcp-server/commit/c82a14e6480b417f3dff4bb3061b15d98be124ad)) by [@MQ37](https://github.com/MQ37), closes [#267](https://github.com/apify/apify-mcp-server/issues/267)
- Long running tasks ([#360](https://github.com/apify/apify-mcp-server/pull/360)) ([ef2d35d](https://github.com/apify/apify-mcp-server/commit/ef2d35dccd1a4a9dfe53df3f5927e8335c2aca20)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Update node setup in releasing wf ([9a34990](https://github.com/apify/apify-mcp-server/commit/9a34990cee481c918ec21fa15f9b92779a1759f8)) by [@drobnikj](https://github.com/drobnikj)
- Release workflow using --access public param ([fad9ad6](https://github.com/apify/apify-mcp-server/commit/fad9ad60fbfab311c55c9af28debf2544d3646a6)) by [@drobnikj](https://github.com/drobnikj)
- Remove latest tag from npm publish release.yaml ([b1de40e](https://github.com/apify/apify-mcp-server/commit/b1de40e0ffd81e61a136ac1b1dabe9b5a9865f66)) by [@drobnikj](https://github.com/drobnikj)
- Update node to v24 ([#356](https://github.com/apify/apify-mcp-server/pull/356)) ([17a349b](https://github.com/apify/apify-mcp-server/commit/17a349b085fb1b3773a677d2de09d9f2334f12c5)) by [@drobnikj](https://github.com/drobnikj)
- Update AGENTS.md with mcp testing ([#358](https://github.com/apify/apify-mcp-server/pull/358)) ([e81d3e8](https://github.com/apify/apify-mcp-server/commit/e81d3e8369cdb83aaebd7eea5a219954a20ce5a2)) by [@jirispilka](https://github.com/jirispilka)
- Increase timeout for abort tests to reduce flakiness ([#370](https://github.com/apify/apify-mcp-server/pull/370)) ([35a103d](https://github.com/apify/apify-mcp-server/commit/35a103da28911c7576f5804c71f0f66df2901ccf)) by [@MQ37](https://github.com/MQ37), closes [#261](https://github.com/apify/apify-mcp-server/issues/261)
- Return structured content for empty search results in search-apify-docs and store_collection ([#371](https://github.com/apify/apify-mcp-server/pull/371)) ([13af156](https://github.com/apify/apify-mcp-server/commit/13af1568ab2c50cece7163eb9b2da8d2468850ab)) by [@jirispilka](https://github.com/jirispilka)


## [0.6.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.6.2) (2025-12-08)

### :wrench: General

- Update node to v24 ([#356](https://github.com/apify/apify-mcp-server/pull/356)) ([17a349b](https://github.com/apify/apify-mcp-server/commit/17a349b085fb1b3773a677d2de09d9f2334f12c5)) by @drobnikj

## [0.6.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.6.1) (2025-12-05)

### 🐛 Bug Fixes

- Filter out empty enum strings that cause issues with mcp inspector and google adk ([#354](https://github.com/apify/apify-mcp-server/pull/354)) ([91b9b90](https://github.com/apify/apify-mcp-server/commit/91b9b90a02c6c860158800c15476753c8cdf4aca)) by [@MQ37](https://github.com/MQ37)


## [0.6.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.6.0) (2025-12-04)

### 🚀 Features

- Add server instructions ([#342](https://github.com/apify/apify-mcp-server/pull/342)) ([25a3a07](https://github.com/apify/apify-mcp-server/commit/25a3a0781a78f4fc6d631aa66d7e5ccc8aea8cdc)) by [@jirispilka](https://github.com/jirispilka)
- Update package.json to require node &gt;= 20 ([#346](https://github.com/apify/apify-mcp-server/pull/346)) ([08629b8](https://github.com/apify/apify-mcp-server/commit/08629b8f3e40ccc1ccc58011c823f451c9e2681d)) by [@jirispilka](https://github.com/jirispilka)
- Telemery add soft fail for client errors ([#350](https://github.com/apify/apify-mcp-server/pull/350)) ([f3a23a2](https://github.com/apify/apify-mcp-server/commit/f3a23a2f474de5950a32c10bac81b36d270d2445)) by [@jirispilka](https://github.com/jirispilka)
- Structured output for the crucial tools ([#349](https://github.com/apify/apify-mcp-server/pull/349)) ([fb17b1e](https://github.com/apify/apify-mcp-server/commit/fb17b1e02ce6e8a7988ba26324f5ebe8b349d34b)) by [@MQ37](https://github.com/MQ37)
- Add eslint from apify-core, add AGENTS.md ([#351](https://github.com/apify/apify-mcp-server/pull/351)) ([77a7bd5](https://github.com/apify/apify-mcp-server/commit/77a7bd5cf5ca01f44eb276deae6c79210a5b24dd)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Structured output add instructions for the agent since some clients consider only structured output if present ([#352](https://github.com/apify/apify-mcp-server/pull/352)) ([a534789](https://github.com/apify/apify-mcp-server/commit/a53478964e17e8e29602f4f3baae43e639013d2e)) by [@MQ37](https://github.com/MQ37)


## [0.5.9](https://github.com/apify/apify-mcp-server/releases/tag/v0.5.9) (2025-11-28)

### 🚀 Features

- Add tool context to judge prompt and improve evaluation accuracy ([#334](https://github.com/apify/apify-mcp-server/pull/334)) ([1eaec5b](https://github.com/apify/apify-mcp-server/commit/1eaec5b517eef12dcf63f7ab95e7828f44035302)) by [@yfe404](https://github.com/yfe404)
- Unauth mode for docs tools ([#341](https://github.com/apify/apify-mcp-server/pull/341)) ([e041a98](https://github.com/apify/apify-mcp-server/commit/e041a98dbac4923455c1e62da2a72cd0b12ac509)) by [@MQ37](https://github.com/MQ37)


## [0.5.8](https://github.com/apify/apify-mcp-server/releases/tag/v0.5.8) (2025-11-27)

### 🚀 Features

- Segment telemetry ([#329](https://github.com/apify/apify-mcp-server/pull/329)) ([fa8f421](https://github.com/apify/apify-mcp-server/commit/fa8f4217378ec0f6a206959bcd0a1ef60df2821f)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Log mcp_client_capabilities as object (not json) ([#340](https://github.com/apify/apify-mcp-server/pull/340)) ([541b3fb](https://github.com/apify/apify-mcp-server/commit/541b3fb3146473573bda012d191d48f90add39e9)) by [@jirispilka](https://github.com/jirispilka)


## [0.5.6](https://github.com/apify/apify-mcp-server/releases/tag/v0.5.6) (2025-11-19)

### 🚀 Features

- Add tool annotations ([#333](https://github.com/apify/apify-mcp-server/pull/333)) ([149cbbc](https://github.com/apify/apify-mcp-server/commit/149cbbc7f5ee1db6c4bed68b2beead4197e990b3)) by [@jirispilka](https://github.com/jirispilka), closes [#327](https://github.com/apify/apify-mcp-server/issues/327)
- Improve error handling (required for claude connector) ([#331](https://github.com/apify/apify-mcp-server/pull/331)) ([005db2a](https://github.com/apify/apify-mcp-server/commit/005db2a3af24595e67d9548597ca09302be0f9fa)) by [@jirispilka](https://github.com/jirispilka)


## [0.5.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.5.5) (2025-11-14)

### 🚀 Features

- Refactor(logging): centralize HTTP error logging  ([#336](https://github.com/apify/apify-mcp-server/pull/336)) ([7b0a52d](https://github.com/apify/apify-mcp-server/commit/7b0a52d1e3baeb732747b1cbf58cb70ad1a135a7)) by [@jirispilka](https://github.com/jirispilka)


## [0.5.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.5.2) (2025-11-12)

### 🚀 Features

- Update search-actors tool ([#321](https://github.com/apify/apify-mcp-server/pull/321)) ([602abc5](https://github.com/apify/apify-mcp-server/commit/602abc55bff1f59e937d8e24acc8d7aad64852c2)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Update readme, add image with clients ([#326](https://github.com/apify/apify-mcp-server/pull/326)) ([da560ab](https://github.com/apify/apify-mcp-server/commit/da560abcbd8b7cb2553032899b8cc963357495e5)) by [@jirispilka](https://github.com/jirispilka)
- Deduplicate error logs, use info for 404&#x2F;400 errors, fix ajv validate when it contains $ref ([#335](https://github.com/apify/apify-mcp-server/pull/335)) ([0ebbf50](https://github.com/apify/apify-mcp-server/commit/0ebbf5069a38e4168c5b031764136c66db4f2e18)) by [@jirispilka](https://github.com/jirispilka)


## [0.5.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.5.1) (2025-10-27)

### 🚀 Features

- Improve tool output json markdown format ([#320](https://github.com/apify/apify-mcp-server/pull/320)) ([232a71e](https://github.com/apify/apify-mcp-server/commit/232a71ed59eefa7c9697e1dc3081fd05474e6283)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Actor tool input schema remove the schemaVersion that cause issues with Gemini CLI ([#319](https://github.com/apify/apify-mcp-server/pull/319)) ([6ade35d](https://github.com/apify/apify-mcp-server/commit/6ade35d8a73e9be9426137dc6e8ad8e07321089a)) by [@MQ37](https://github.com/MQ37), closes [#295](https://github.com/apify/apify-mcp-server/issues/295)


## [0.5.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.5.0) (2025-10-22)

### 🚀 Features

- MCP tool calling evaluations in CI&#x2F;CD ([#313](https://github.com/apify/apify-mcp-server/pull/313)) ([a971322](https://github.com/apify/apify-mcp-server/commit/a971322850e586d655b8481e3a8df82b03005cc1)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Capture PR number on merge to master ([#314](https://github.com/apify/apify-mcp-server/pull/314)) ([e3a3587](https://github.com/apify/apify-mcp-server/commit/e3a358770eaab2fc970f0a03c2507185ef645179)) by [@jirispilka](https://github.com/jirispilka)
- Add correct PR number in the evals ([#315](https://github.com/apify/apify-mcp-server/pull/315)) ([69c540e](https://github.com/apify/apify-mcp-server/commit/69c540ed52fe9037bf2c14cb8e3bcd297be1c22f)) by [@jirispilka](https://github.com/jirispilka)
- Call-actor output length ([#317](https://github.com/apify/apify-mcp-server/pull/317)) ([f99efbf](https://github.com/apify/apify-mcp-server/commit/f99efbfc96f0b3ac3a2e614d779f0bcbd3614d31)) by [@MQ37](https://github.com/MQ37)


## [0.4.28](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.28) (2025-10-13)

### 🚀 Features

- Filter Actors in `search-actors` when in agentic payments mode  ([#307](https://github.com/apify/apify-mcp-server/pull/307)) ([bf894cf](https://github.com/apify/apify-mcp-server/commit/bf894cf32df76ef454639e12ed05010633327f7b)) by [@stepskop](https://github.com/stepskop), closes [#305](https://github.com/apify/apify-mcp-server/issues/305)

### 🐛 Bug Fixes

- Disable client capabilities tools swapping ([#312](https://github.com/apify/apify-mcp-server/pull/312)) ([a41f751](https://github.com/apify/apify-mcp-server/commit/a41f7517fa2f59c764f12683103d596678884f74)) by [@MQ37](https://github.com/MQ37)


## [0.4.27](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.27) (2025-10-10)

### 🐛 Bug Fixes

- Client capabilities tool swapping ([#311](https://github.com/apify/apify-mcp-server/pull/311)) ([285548d](https://github.com/apify/apify-mcp-server/commit/285548ddbfca1a3fd6bb7ccc1983c79ce985c483)) by [@MQ37](https://github.com/MQ37)


## [0.4.26](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.26) (2025-10-10)

### 🐛 Bug Fixes

- Client capabilities detection ([#310](https://github.com/apify/apify-mcp-server/pull/310)) ([8673ae3](https://github.com/apify/apify-mcp-server/commit/8673ae38f2b67c9172991312b7323bd500beba17)) by [@MQ37](https://github.com/MQ37)


## [0.4.25](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.25) (2025-10-10)

### 🐛 Bug Fixes

- Calling mcp server when calling wihtout any tool name and add integration test case ([#309](https://github.com/apify/apify-mcp-server/pull/309)) ([e368c97](https://github.com/apify/apify-mcp-server/commit/e368c97ed3a3957502016c9279fccc5d739b6b86)) by [@MQ37](https://github.com/MQ37)


## [0.4.24](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.24) (2025-10-09)

### 🐛 Bug Fixes

- Clone also the internal tools for skyfire mode ([#308](https://github.com/apify/apify-mcp-server/pull/308)) ([60e20cf](https://github.com/apify/apify-mcp-server/commit/60e20cfc97b301d4c9704656761cfaf7232a7333)) by [@MQ37](https://github.com/MQ37)


## [0.4.23](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.23) (2025-10-09)

### 🐛 Bug Fixes

- Call-actor mcp with invalid tool name ([#303](https://github.com/apify/apify-mcp-server/pull/303)) ([6f2e5c3](https://github.com/apify/apify-mcp-server/commit/6f2e5c3d27d066c03ac2418dcff6a72964b054b4)) by [@MQ37](https://github.com/MQ37)
- Simplify error handling and return the error message for all errors ([#306](https://github.com/apify/apify-mcp-server/pull/306)) ([4512904](https://github.com/apify/apify-mcp-server/commit/45129041ebbfc048c09ca411c9e9ac0ede80c37e)) by [@MQ37](https://github.com/MQ37)


## [0.4.21](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.21) (2025-10-01)

### 🚀 Features

- Swap call-actor with add-actor for actors tool category for supported clients ([#299](https://github.com/apify/apify-mcp-server/pull/299)) ([f8c2f2d](https://github.com/apify/apify-mcp-server/commit/f8c2f2df29b51424af8ae005ade123ec1a89b582)) by [@MQ37](https://github.com/MQ37)


## [0.4.20](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.20) (2025-09-30)

### 🐛 Bug Fixes

- Comment out skyfire input schema modification ([#296](https://github.com/apify/apify-mcp-server/pull/296)) ([86077f0](https://github.com/apify/apify-mcp-server/commit/86077f046036f2d58ac6d2ed527a06448c943497)) by [@jirispilka](https://github.com/jirispilka)
- Deep clone tools before modifying descriptions for skyfire to prevent state incostentcy ([#297](https://github.com/apify/apify-mcp-server/pull/297)) ([02945f9](https://github.com/apify/apify-mcp-server/commit/02945f9ad0bb68c587d6d7fdbb196f71cd44f894)) by [@MQ37](https://github.com/MQ37)
- Revert skyfire schema comment ([#298](https://github.com/apify/apify-mcp-server/pull/298)) ([b87d32c](https://github.com/apify/apify-mcp-server/commit/b87d32c7a7fa49193c9ba76350e268585a645ee0)) by [@MQ37](https://github.com/MQ37)


## [0.4.19](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.19) (2025-09-27)

### 🚀 Features

- Better MCP server description ([#294](https://github.com/apify/apify-mcp-server/pull/294)) ([2118ebc](https://github.com/apify/apify-mcp-server/commit/2118ebc9f691fa8f003ff1c959cddebe3cea9ded)) by [@jancurn](https://github.com/jancurn)


## [0.4.18](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.18) (2025-09-26)

### 🚀 Features

- Add server.json for official MCP registry ([#276](https://github.com/apify/apify-mcp-server/pull/276)) ([f9a23e1](https://github.com/apify/apify-mcp-server/commit/f9a23e1e19b24e6b363f1fbf9377a122a5fdba19)) by [@vystrcild](https://github.com/vystrcild)

### 🐛 Bug Fixes

- Increase ACTOR_ENUM_MAX_LENGTH from 200 to 2000 to ensure that geocode are not removed ([#292](https://github.com/apify/apify-mcp-server/pull/292)) ([9969960](https://github.com/apify/apify-mcp-server/commit/99699601fd19950ff782f3ce1e9423b3bfb9c9d3)) by [@jirispilka](https://github.com/jirispilka)
- Provide better output. Fix datasetId in examples ([#293](https://github.com/apify/apify-mcp-server/pull/293)) ([4f28d9b](https://github.com/apify/apify-mcp-server/commit/4f28d9bc76e45bd7699541eb5fd81cc9c9e77ba2)) by [@jirispilka](https://github.com/jirispilka)


## [0.4.17](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.17) (2025-09-25)

### 🚀 Features

- Improve README.md ([#291](https://github.com/apify/apify-mcp-server/pull/291)) ([27d41d1](https://github.com/apify/apify-mcp-server/commit/27d41d163b9301e3a7619cd630b7acbb79f9c5e8)) by [@jancurn](https://github.com/jancurn)


## [0.4.16](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.16) (2025-09-24)

### 🐛 Bug Fixes

- Release cicd ([#289](https://github.com/apify/apify-mcp-server/pull/289)) ([c2b950a](https://github.com/apify/apify-mcp-server/commit/c2b950af6b8c45150ba128392ee80fec6c36f62d)) by [@jirispilka](https://github.com/jirispilka)


## [0.4.15](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.15) (2025-09-24)

### 🐛 Bug Fixes

- Actorized MCP servers have 30 seconds timeout to connect ([#272](https://github.com/apify/apify-mcp-server/pull/272)) ([cdffc3e](https://github.com/apify/apify-mcp-server/commit/cdffc3e80bcd3cd1410e4d8d7edf3e58c4202a37)) by [@MichalKalita](https://github.com/MichalKalita), closes [#250](https://github.com/apify/apify-mcp-server/issues/250)
- Actor card markdown ([#285](https://github.com/apify/apify-mcp-server/pull/285)) ([73e3115](https://github.com/apify/apify-mcp-server/commit/73e3115b86466e268048590102fecffeaf5f7d86)) by [@jirispilka](https://github.com/jirispilka), closes [#286](https://github.com/apify/apify-mcp-server/issues/286)
- Change dxt to mcpb in release cicd ([#281](https://github.com/apify/apify-mcp-server/pull/281)) ([150ff39](https://github.com/apify/apify-mcp-server/commit/150ff392ef987281a629f35e1e392b9073481be9)) by [@MQ37](https://github.com/MQ37)
- Update changelog.md, fix ci ([#288](https://github.com/apify/apify-mcp-server/pull/288)) ([b74631e](https://github.com/apify/apify-mcp-server/commit/b74631ea39d2fd57cf4a2c15e0978d549617d944)) by [@jirispilka](https://github.com/jirispilka)


## [0.4.14](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.14) (2025-09-24)

### 🐛 Bug Fixes

## [0.4.13](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.13) (2025-09-19)

### 🚀 Features

- Update sdk to 1.18.1 to fix write after end ([#279](https://github.com/apify/apify-mcp-server/pull/279)) ([559354a](https://github.com/apify/apify-mcp-server/commit/559354afe513a74a20b5a0bd3efd6f15f909248a)) by [@MQ37](https://github.com/MQ37)


## [0.4.12](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.12) (2025-09-18)

### 🚀 Features

- Call-actor add support for MCP server Actors ([#274](https://github.com/apify/apify-mcp-server/pull/274)) ([84a8f8f](https://github.com/apify/apify-mcp-server/commit/84a8f8f37aadbbf017c2cc002718a858a09b9190)) by [@MQ37](https://github.com/MQ37), closes [#247](https://github.com/apify/apify-mcp-server/issues/247)

### 🐛 Bug Fixes

- Duplicate skyfire description when listing tools multiple times ([#277](https://github.com/apify/apify-mcp-server/pull/277)) ([aecc147](https://github.com/apify/apify-mcp-server/commit/aecc147e31a01d4fbab90930fd1c5682f96274b6)) by [@MQ37](https://github.com/MQ37)

## [0.4.10](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.10) (2025-09-15)

### 🚀 Features

- Add dev get html skeleton tool ([#273](https://github.com/apify/apify-mcp-server/pull/273)) ([29f5cbd](https://github.com/apify/apify-mcp-server/commit/29f5cbd5720462c96fec9c101a813abea5611333)) by [@MQ37](https://github.com/MQ37)


## [0.4.9](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.9) (2025-09-12)

### 🚀 Features

- Agentic payments v2 ([#266](https://github.com/apify/apify-mcp-server/pull/266)) ([2733d4e](https://github.com/apify/apify-mcp-server/commit/2733d4e798a10532430238fd78ffbb69d08dd2c1)) by [@MQ37](https://github.com/MQ37), closes [#263](https://github.com/apify/apify-mcp-server/issues/263)


## [0.4.7](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.7) (2025-09-09)

### 🚀 Features

- Improve actor tool output ([#260](https://github.com/apify/apify-mcp-server/pull/260)) ([7ef726d](https://github.com/apify/apify-mcp-server/commit/7ef726d59c49355dc5caa48def838a0f5ebf97c8)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Error when content type is json ([#265](https://github.com/apify/apify-mcp-server/pull/265)) ([279293f](https://github.com/apify/apify-mcp-server/commit/279293f2ee0ca7ddf1bb935b1c6135747e79ede3)) by [@MichalKalita](https://github.com/MichalKalita), closes [#264](https://github.com/apify/apify-mcp-server/issues/264)


## [0.4.5](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.5) (2025-09-04)

### 🚀 Features

- Cancellable Actor run ([#228](https://github.com/apify/apify-mcp-server/pull/228)) ([9fc9094](https://github.com/apify/apify-mcp-server/commit/9fc9094f65c5ac70ec8f3d8d6a43ac7839b34cb1)) by [@MichalKalita](https://github.com/MichalKalita), closes [#160](https://github.com/apify/apify-mcp-server/issues/160)

### 🐛 Bug Fixes

- Handle deprecated tool preview ([#251](https://github.com/apify/apify-mcp-server/pull/251)) ([ff565f7](https://github.com/apify/apify-mcp-server/commit/ff565f7a77b57dd847411466c961f427ba56c371)) by [@jirispilka](https://github.com/jirispilka), closes [#252](https://github.com/apify/apify-mcp-server/issues/252)


## [0.4.4](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.4) (2025-08-28)

### 🐛 Bug Fixes

- Add resource list method to prevent client not respecting capabilities from crashing, update manifest.json for dxt ([#249](https://github.com/apify/apify-mcp-server/pull/249)) ([1dca956](https://github.com/apify/apify-mcp-server/commit/1dca956e5deb3efbb604005710fdbf2794202321)) by [@MQ37](https://github.com/MQ37)


## [0.4.3](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.3) (2025-08-27)

### 🐛 Bug Fixes

- Dxt manifest fix prompts ([#246](https://github.com/apify/apify-mcp-server/pull/246)) ([7c89f38](https://github.com/apify/apify-mcp-server/commit/7c89f388c40e756a5f9fcad18ffe31e960962343)) by [@MQ37](https://github.com/MQ37)


## [0.4.2](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.2) (2025-08-27)


## [0.4.1](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.1) (2025-08-27)

### 🚀 Features

- Implement mcp logging set level request handler ([#242](https://github.com/apify/apify-mcp-server/pull/242)) ([339d556](https://github.com/apify/apify-mcp-server/commit/339d556bd378c36e3091515bda7d6086cdda69ab)) by [@MQ37](https://github.com/MQ37), closes [#231](https://github.com/apify/apify-mcp-server/issues/231)


## [0.4.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.0) (2025-08-26)


## [0.4.0](https://github.com/apify/apify-mcp-server/releases/tag/v0.4.0) (2025-08-26)

### 🚀 Features

- **input:** Allow empty tools and actors to allow  greater control of exposed tools ([#218](https://github.com/apify/apify-mcp-server/pull/218)) ([a4a8638](https://github.com/apify/apify-mcp-server/commit/a4a86389fb65bed099974993ab34b63f7159064d)) by [@MQ37](https://github.com/MQ37), closes [#214](https://github.com/apify/apify-mcp-server/issues/214)

### 🐛 Bug Fixes

- Description in package.json and manifest.json ([#234](https://github.com/apify/apify-mcp-server/pull/234)) ([9f4bcfa](https://github.com/apify/apify-mcp-server/commit/9f4bcfa59df231d12efe1ca574641943c1d1e26e)) by [@jirispilka](https://github.com/jirispilka)
- Change github repository links ([#237](https://github.com/apify/apify-mcp-server/pull/237)) ([6216fa4](https://github.com/apify/apify-mcp-server/commit/6216fa40638616c481ce401cd671a112e897e42a)) by [@jirispilka](https://github.com/jirispilka)


## [0.3.9](https://github.com/apify/actors-mcp-server/releases/tag/v0.3.9) (2025-08-21)


## [0.3.9](https://github.com/apify/actors-mcp-server/releases/tag/v0.3.9) (2025-08-21)

### 🚀 Features

- **dxt:** Add mcp tool configuration options ([#221](https://github.com/apify/actors-mcp-server/pull/221)) ([5b305c5](https://github.com/apify/actors-mcp-server/commit/5b305c5239ae515a966c055b356d0bc3b90ee301)) by [@MQ37](https://github.com/MQ37), closes [#219](https://github.com/apify/actors-mcp-server/issues/219)
- Prepare for dockerhub integration, prepare dockerfile, add support for reading config from env vars for stdio ([#224](https://github.com/apify/actors-mcp-server/pull/224)) ([08c62be](https://github.com/apify/actors-mcp-server/commit/08c62be284032bc1d5f4ccb25301129fc1ea2c58)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Improve beta release cicd ([#202](https://github.com/apify/actors-mcp-server/pull/202)) ([2bd1ad7](https://github.com/apify/actors-mcp-server/commit/2bd1ad74e2aec01d7ae37750846abe3fbf66a4e7)) by [@MQ37](https://github.com/MQ37), closes [#80](https://github.com/apify/actors-mcp-server/issues/80)
- Actor input transform array items type inference ([#225](https://github.com/apify/actors-mcp-server/pull/225)) ([eb38160](https://github.com/apify/actors-mcp-server/commit/eb381603edd00c82678c89a2fa6aa31720295e99)) by [@MQ37](https://github.com/MQ37), closes [#217](https://github.com/apify/actors-mcp-server/issues/217)
- Dockerhub init unauth server start and tool list ([#227](https://github.com/apify/actors-mcp-server/pull/227)) ([87b2f2c](https://github.com/apify/actors-mcp-server/commit/87b2f2c470e1bddc92a568e8e826fc2ed8bfc1a9)) by [@MQ37](https://github.com/MQ37)
- Dxt rename sever to apify-mcp-server ([#232](https://github.com/apify/actors-mcp-server/pull/232)) ([c5e51df](https://github.com/apify/actors-mcp-server/commit/c5e51df79c3a6dd037f114d4aa4bd3ecf7db8641)) by [@MQ37](https://github.com/MQ37)


## [0.3.8](https://github.com/apify/actors-mcp-server/releases/tag/v0.3.8) (2025-08-08)

### 🐛 Bug Fixes

- Change log message for actor-mcp ([#211](https://github.com/apify/actors-mcp-server/pull/211)) ([3697b9f](https://github.com/apify/actors-mcp-server/commit/3697b9f48ab3c3b51dfe773375f6493197df7fa9)) by [@jirispilka](https://github.com/jirispilka)


## [0.3.7](https://github.com/apify/actors-mcp-server/releases/tag/v0.3.7) (2025-08-07)

### 🐛 Bug Fixes

- Change description in DXT file ([#209](https://github.com/apify/actors-mcp-server/pull/209)) ([4608963](https://github.com/apify/actors-mcp-server/commit/460896398d4f5999f8154bb51d09c254552d6224)) by [@jirispilka](https://github.com/jirispilka)


## [0.3.6](https://github.com/apify/actors-mcp-server/releases/tag/v0.3.6) (2025-08-06)

### 🚀 Features

- Update dxt file ([#208](https://github.com/apify/actors-mcp-server/pull/208)) ([1bedc59](https://github.com/apify/actors-mcp-server/commit/1bedc59cb4a0e3bf5abd493298ec4fecb9c40fef)) by [@jirispilka](https://github.com/jirispilka)


## [0.3.5](https://github.com/apify/actors-mcp-server/releases/tag/v0.3.5) (2025-08-06)

### 🐛 Bug Fixes

- Adding non existent Actor ([#205](https://github.com/apify/actors-mcp-server/pull/205)) ([b82fb1b](https://github.com/apify/actors-mcp-server/commit/b82fb1b15a734a556dad171ed428d4440c6176f1)) by [@MQ37](https://github.com/MQ37)


## [0.3.4](https://github.com/apify/actors-mcp-server/releases/tag/v0.3.4) (2025-08-06)

### 🚀 Features

- Change logs to structured format ([#207](https://github.com/apify/actors-mcp-server/pull/207)) ([3f30e1d](https://github.com/apify/actors-mcp-server/commit/3f30e1dcb5c70767ddbbe375ef7ae8ba06a29e66)) by [@jirispilka](https://github.com/jirispilka)


## [0.3.3](https://github.com/apify/actors-mcp-server/releases/tag/v0.3.3) (2025-08-05)

### 🚀 Features

- Change info logs to debug ([#204](https://github.com/apify/actors-mcp-server/pull/204)) ([1f45d7f](https://github.com/apify/actors-mcp-server/commit/1f45d7fb45dbd18e69687eeb89fb098969a6228d)) by [@jirispilka](https://github.com/jirispilka)


## [0.3.2](https://github.com/apify/actors-mcp-server/releases/tag/v0.3.2) (2025-08-01)

### 🚀 Features

- Add images with a new Apify logo ([#191](https://github.com/apify/actors-mcp-server/pull/191)) ([cc5ded9](https://github.com/apify/actors-mcp-server/commit/cc5ded9e6f1b5f325dd4010c67b1ba920aa3350e)) by [@jirispilka](https://github.com/jirispilka)
- Add tool to get dataset schema so LLMs can understand dataset structure without fetching everything ([#190](https://github.com/apify/actors-mcp-server/pull/190)) ([9ad36d1](https://github.com/apify/actors-mcp-server/commit/9ad36d1a6ea29abbb310549183a060063bec5269)) by [@jirispilka](https://github.com/jirispilka)
- Return Actor card in markdown ([#195](https://github.com/apify/actors-mcp-server/pull/195)) ([bfd9016](https://github.com/apify/actors-mcp-server/commit/bfd9016726d237dc2fa7e6b6e1bce2c177cfdc54)) by [@jirispilka](https://github.com/jirispilka), closes [#181](https://github.com/apify/actors-mcp-server/issues/181)
- Handle Apify specific input schema props ([#196](https://github.com/apify/actors-mcp-server/pull/196)) ([820cff8](https://github.com/apify/actors-mcp-server/commit/820cff8f6bfa87467c1fa58c93794d1a9017ca6d)) by [@MQ37](https://github.com/MQ37), closes [#182](https://github.com/apify/actors-mcp-server/issues/182)
- Tools dump ([#199](https://github.com/apify/actors-mcp-server/pull/199)) ([b657795](https://github.com/apify/actors-mcp-server/commit/b657795b052ddbf5abc1c4300cb0f663b8abce71)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Failing integration test ([#200](https://github.com/apify/actors-mcp-server/pull/200)) ([a48aa0a](https://github.com/apify/actors-mcp-server/commit/a48aa0a3b9f4108b913746529bf800680b57fb98)) by [@MQ37](https://github.com/MQ37)



## [0.3.1](https://github.com/apify/actors-mcp-server/releases/tag/v0.3.1) (2025-07-24)

### 🚀 Features

- Release dxt format ([#178](https://github.com/apify/actors-mcp-server/pull/178)) ([0845205](https://github.com/apify/actors-mcp-server/commit/084520524d0c06cbb8be0d18579e180d077a8af7)) by [@MQ37](https://github.com/MQ37)
- Prompts ([#187](https://github.com/apify/actors-mcp-server/pull/187)) ([e672ff2](https://github.com/apify/actors-mcp-server/commit/e672ff2aa69d6f0af5f4998068763905e46b0110)) by [@MQ37](https://github.com/MQ37), closes [#109](https://github.com/apify/actors-mcp-server/issues/109)

### 🐛 Bug Fixes

- Export internals for apify-mcp-server ([#179](https://github.com/apify/actors-mcp-server/pull/179)) ([e1f529d](https://github.com/apify/actors-mcp-server/commit/e1f529d877def284e7622a220c042eb9dcb1fb9d)) by [@MQ37](https://github.com/MQ37)


## [0.2.15](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.15) (2025-07-21)

### 🚀 Features

- Add video tutorial into the Actor README. Simplify README ([#175](https://github.com/apify/actors-mcp-server/pull/175)) ([3547521](https://github.com/apify/actors-mcp-server/commit/3547521e23bbf9a5d49cb75f8ff275e88dfe5be4)) by [@jirispilka](https://github.com/jirispilka), closes [#138](https://github.com/apify/actors-mcp-server/issues/138), [#148](https://github.com/apify/actors-mcp-server/issues/148)
- Progress notification ([#173](https://github.com/apify/actors-mcp-server/pull/173)) ([a562f64](https://github.com/apify/actors-mcp-server/commit/a562f642d91f307740eaafcca464f463c512448e)) by [@MichalKalita](https://github.com/MichalKalita), closes [#149](https://github.com/apify/actors-mcp-server/issues/149)
- Update README, make it shorter and concise ([#176](https://github.com/apify/actors-mcp-server/pull/176)) ([134a4ae](https://github.com/apify/actors-mcp-server/commit/134a4aebc3ddfd6b16bba1b49c859b8abe204e56)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Embed thumbnail in README.md ([#177](https://github.com/apify/actors-mcp-server/pull/177)) ([b634125](https://github.com/apify/actors-mcp-server/commit/b6341254e94892bfce0f4a652b0af548923af81a)) by [@jirispilka](https://github.com/jirispilka)


## [0.2.14](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.14) (2025-07-17)

### 🚀 Features

- Add tool selection by feature param ([#172](https://github.com/apify/actors-mcp-server/pull/172)) ([f3b2e4f](https://github.com/apify/actors-mcp-server/commit/f3b2e4f1d204ab01cd0783bbc9930bfc2f84a539)) by [@MQ37](https://github.com/MQ37), closes [#166](https://github.com/apify/actors-mcp-server/issues/166)

### 🐛 Bug Fixes

- Encode Actor input fields containing dots ([#170](https://github.com/apify/actors-mcp-server/pull/170)) ([8dbdc7b](https://github.com/apify/actors-mcp-server/commit/8dbdc7b53da50137fd118631404312c71d8f4381)) by [@MQ37](https://github.com/MQ37)


## [0.2.13](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.13) (2025-07-15)

### 🐛 Bug Fixes

- Actor tool input schema, docs search normalized query ([#168](https://github.com/apify/actors-mcp-server/pull/168)) ([01de757](https://github.com/apify/actors-mcp-server/commit/01de7578cc2276b820410b56a3fb55dc00cb146f)) by [@MQ37](https://github.com/MQ37)


## [0.2.12](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.12) (2025-07-09)

### 🐛 Bug Fixes

- Tool loading by name for beta tools ([#165](https://github.com/apify/actors-mcp-server/pull/165)) ([9bea357](https://github.com/apify/actors-mcp-server/commit/9bea357739ba844c5f9dbda200025857b464a630)) by [@MQ37](https://github.com/MQ37)


## [0.2.11](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.11) (2025-07-09)

### 🐛 Bug Fixes

- Improve generic actor-call tool and hide it behind beta flag ([#164](https://github.com/apify/actors-mcp-server/pull/164)) ([fea5336](https://github.com/apify/actors-mcp-server/commit/fea5336a8cef337e339f7cf0a248c5e52e121635)) by [@MQ37](https://github.com/MQ37)


## [0.2.10](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.10) (2025-07-09)

### 🚀 Features

- Limit tools to discovery, dynamic Actor management, and help; simplify Actor input schema; return all dataset items at once with only relevant fields in outputs ([#158](https://github.com/apify/actors-mcp-server/pull/158)) ([dd7a924](https://github.com/apify/actors-mcp-server/commit/dd7a924a05373c9afc16b585ef3dd0c0a51dc647)) by [@MQ37](https://github.com/MQ37), closes [#121](https://github.com/apify/actors-mcp-server/issues/121), [#152](https://github.com/apify/actors-mcp-server/issues/152), [#153](https://github.com/apify/actors-mcp-server/issues/153), [#159](https://github.com/apify/actors-mcp-server/issues/159)
- Call-actor tool ([#161](https://github.com/apify/actors-mcp-server/pull/161)) ([7d00f9d](https://github.com/apify/actors-mcp-server/commit/7d00f9d3cf78e10a68e9d976783e8463099a407a)) by [@MichalKalita](https://github.com/MichalKalita), closes [#155](https://github.com/apify/actors-mcp-server/issues/155)
- Apify docs tools ([#162](https://github.com/apify/actors-mcp-server/pull/162)) ([9bdb198](https://github.com/apify/actors-mcp-server/commit/9bdb1982907058206df35e24d9e3073664d47f81)) by [@MQ37](https://github.com/MQ37)

### 🐛 Bug Fixes

- Proxy&#x2F;actor mcp server notifications ([#163](https://github.com/apify/actors-mcp-server/pull/163)) ([7c0e613](https://github.com/apify/actors-mcp-server/commit/7c0e6138ef1a25af746f07a3c5730298d121d029)) by [@MQ37](https://github.com/MQ37), closes [#154](https://github.com/apify/actors-mcp-server/issues/154)


## [0.2.9](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.9) (2025-07-03)

### 🚀 Features

- Add support for Actorized MCP servers streamable transport. Refactor Actors as a tool adding logic. Update Apify client and SDK and MCP SDK. Refactor standby Actor MCP web server to support multiple concurrent clients. ([#151](https://github.com/apify/actors-mcp-server/pull/151)) ([c2527af](https://github.com/apify/actors-mcp-server/commit/c2527af22fd29adbff74709d50b5eed1a64032b8)) by [@MQ37](https://github.com/MQ37), closes [#89](https://github.com/apify/actors-mcp-server/issues/89), [#100](https://github.com/apify/actors-mcp-server/issues/100), [#118](https://github.com/apify/actors-mcp-server/issues/118)


## [0.2.8](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.8) (2025-06-24)

### 🚀 Features

- Dynamic actor loading is enabled by default ([#147](https://github.com/apify/actors-mcp-server/pull/147)) ([261e1aa](https://github.com/apify/actors-mcp-server/commit/261e1aa40d88e499121b047fb07f24459fb2b0e1)) by [@MichalKalita](https://github.com/MichalKalita), closes [#144](https://github.com/apify/actors-mcp-server/issues/144)


## [0.2.7](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.7) (2025-06-23)

### 🐛 Bug Fixes

- Explicitly clear resources ([#136](https://github.com/apify/actors-mcp-server/pull/136)) ([779d2ba](https://github.com/apify/actors-mcp-server/commit/779d2ba2407bcd5fbdd89d3201463a784e67c931)) by [@jirispilka](https://github.com/jirispilka)
- Readme Actors list ([#141](https://github.com/apify/actors-mcp-server/pull/141)) ([dc0a332](https://github.com/apify/actors-mcp-server/commit/dc0a332c8dbe450290d4acb5a19759545edf3c32)) by [@MQ37](https://github.com/MQ37)
- Notifications ([#145](https://github.com/apify/actors-mcp-server/pull/145)) ([d96c427](https://github.com/apify/actors-mcp-server/commit/d96c42775db86f563c1012285c4a42f12fc23a19)) by [@MQ37](https://github.com/MQ37)
- Disable search for rental Actors ([#142](https://github.com/apify/actors-mcp-server/pull/142)) ([d7bdb9e](https://github.com/apify/actors-mcp-server/commit/d7bdb9e958e5250c7f06b282512e4d98150e24bb)) by [@MQ37](https://github.com/MQ37), closes [#135](https://github.com/apify/actors-mcp-server/issues/135)


## [0.2.6](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.6) (2025-06-13)

### 🐛 Bug Fixes

- Fixed ajv compile also for MCP proxy tools ([#140](https://github.com/apify/actors-mcp-server/pull/140)) ([5e6e618](https://github.com/apify/actors-mcp-server/commit/5e6e6189984b1cd8bcbbd986d63888810695367a)) by [@MQ37](https://github.com/MQ37)


## [0.2.5](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.5) (2025-06-13)

### 🐛 Bug Fixes

- Ajv compile memory leak ([#139](https://github.com/apify/actors-mcp-server/pull/139)) ([924053e](https://github.com/apify/actors-mcp-server/commit/924053e372ebbb39e4e96ca5abf14bae2b2dfde9)) by [@MQ37](https://github.com/MQ37)


## [0.2.4](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.4) (2025-06-04)

### 🚀 Features

- Update image in README and fix Actor README ([#134](https://github.com/apify/actors-mcp-server/pull/134)) ([2fcd4c0](https://github.com/apify/actors-mcp-server/commit/2fcd4c00b682f5080d5e57da10a74a3801cb87ee)) by [@jirispilka](https://github.com/jirispilka)


## [0.2.3](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.3) (2025-06-04)

### 🐛 Bug Fixes

- Hack tool call from claude-desktop. Claude is using prefix local ([#133](https://github.com/apify/actors-mcp-server/pull/133)) ([4dd3a6d](https://github.com/apify/actors-mcp-server/commit/4dd3a6d135989d9de8c1f4dd4c11c5e1638b4a55)) by [@jirispilka](https://github.com/jirispilka)


## [0.2.2](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.2) (2025-05-30)

### 🚀 Features

- Update Readme.md with legacy information ([#129](https://github.com/apify/actors-mcp-server/pull/129)) ([0b2b329](https://github.com/apify/actors-mcp-server/commit/0b2b329a7bc2dfc764fcc9a368d813e2d2acce46)) by [@vystrcild](https://github.com/vystrcild)

### 🐛 Bug Fixes

- Actor add response ([#128](https://github.com/apify/actors-mcp-server/pull/128)) ([8754dd2](https://github.com/apify/actors-mcp-server/commit/8754dd2767581f026048aa58fdc44798711fc4dc)) by [@MQ37](https://github.com/MQ37)
- Error and input handling ([#130](https://github.com/apify/actors-mcp-server/pull/130)) ([0b0331c](https://github.com/apify/actors-mcp-server/commit/0b0331cfde11501b528b86b192abb513682cd0cd)) by [@MQ37](https://github.com/MQ37)


## [0.2.0](https://github.com/apify/actors-mcp-server/releases/tag/v0.2.0) (2025-05-26)

### 🚀 Features

- Normal Actor tools cache ([#117](https://github.com/apify/actors-mcp-server/pull/117)) ([1a3ce16](https://github.com/apify/actors-mcp-server/commit/1a3ce16026d44e49fc1b930c03cae2f4631d11ca)) by [@MQ37](https://github.com/MQ37)
- Tool state handler ([#116](https://github.com/apify/actors-mcp-server/pull/116)) ([681c466](https://github.com/apify/actors-mcp-server/commit/681c466e0f06352fa528e1a56f6bbe93d0207312)) by [@MQ37](https://github.com/MQ37)
- Add Actor runs API, dataset API, KV-store  ([#122](https://github.com/apify/actors-mcp-server/pull/122)) ([7b99e85](https://github.com/apify/actors-mcp-server/commit/7b99e85c46f3e930fa34bc9f4afc8898f0281483)) by [@jirispilka](https://github.com/jirispilka), closes [#79](https://github.com/apify/actors-mcp-server/issues/79)

### 🐛 Bug Fixes

- Apify-mcp-server max listeners warning ([#113](https://github.com/apify/actors-mcp-server/pull/113)) ([219f8ee](https://github.com/apify/actors-mcp-server/commit/219f8eeea3174b6cd44af08d563d2f65db23aa3f)) by [@MQ37](https://github.com/MQ37)
- Use a new API to get Actor default build ([#114](https://github.com/apify/actors-mcp-server/pull/114)) ([6236e44](https://github.com/apify/actors-mcp-server/commit/6236e442455522c10fcd8a3ac7a91d086f941378)) by [@jirispilka](https://github.com/jirispilka)
- Update README.md ([#123](https://github.com/apify/actors-mcp-server/pull/123)) ([2b82932](https://github.com/apify/actors-mcp-server/commit/2b82932e19af7bc808536e5dd084904e467d99f1)) by [@samehjarour](https://github.com/samehjarour)
- Cli help ([#125](https://github.com/apify/actors-mcp-server/pull/125)) ([2fe5211](https://github.com/apify/actors-mcp-server/commit/2fe52117c94198022e8585df40418bca09efeee9)) by [@MQ37](https://github.com/MQ37), closes [#124](https://github.com/apify/actors-mcp-server/issues/124)
- Update mcp sdk ([#127](https://github.com/apify/actors-mcp-server/pull/127)) ([eed238e](https://github.com/apify/actors-mcp-server/commit/eed238ed803e3de6fca0338d2b97a25fab0669e7)) by [@MQ37](https://github.com/MQ37), closes [#84](https://github.com/apify/actors-mcp-server/issues/84)


## [0.1.30](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.30) (2025-05-07)

### 🐛 Bug Fixes

- Stdio print error ([#101](https://github.com/apify/actors-mcp-server/pull/101)) ([1964e69](https://github.com/apify/actors-mcp-server/commit/1964e69f5bcf64e47892b4d09044ac40ccd97ac9)) by [@MQ37](https://github.com/MQ37)
- Actor server default tool loading ([#104](https://github.com/apify/actors-mcp-server/pull/104)) ([f4eca84](https://github.com/apify/actors-mcp-server/commit/f4eca8471a933e48ceecf70edf8a8657a27c7978)) by [@MQ37](https://github.com/MQ37)
- Stdio and streamable http client examples ([#106](https://github.com/apify/actors-mcp-server/pull/106)) ([8d58bfa](https://github.com/apify/actors-mcp-server/commit/8d58bfaee377877968c96aa465f0125159b84e8b)) by [@MQ37](https://github.com/MQ37), closes [#105](https://github.com/apify/actors-mcp-server/issues/105)
- Update README with a link to a blog post ([#112](https://github.com/apify/actors-mcp-server/pull/112)) ([bfe9286](https://github.com/apify/actors-mcp-server/commit/bfe92861c8f85c4af50d77c94173e4abedca8f57)) by [@jirispilka](https://github.com/jirispilka), closes [#65](https://github.com/apify/actors-mcp-server/issues/65)


## [0.1.29](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.29) (2025-04-29)

### 🐛 Bug Fixes

- Add tool call timeout ([#93](https://github.com/apify/actors-mcp-server/pull/93)) ([409ad50](https://github.com/apify/actors-mcp-server/commit/409ad50569e5bd2e3dff950c11523a8440a98034)) by [@MQ37](https://github.com/MQ37)
- Adds glama.json file to allow claim the server on Glama ([#95](https://github.com/apify/actors-mcp-server/pull/95)) ([b57fe24](https://github.com/apify/actors-mcp-server/commit/b57fe243e9c12126ed2aaf7b830d7fa45f7a7d1c)) by [@jirispilka](https://github.com/jirispilka), closes [#85](https://github.com/apify/actors-mcp-server/issues/85)
- Code improvements ([#91](https://github.com/apify/actors-mcp-server/pull/91)) ([b43361a](https://github.com/apify/actors-mcp-server/commit/b43361ab63402dc1f64487e01e32024d517c91b5)) by [@MQ37](https://github.com/MQ37)
- Rename tools ([#99](https://github.com/apify/actors-mcp-server/pull/99)) ([45ffae6](https://github.com/apify/actors-mcp-server/commit/45ffae60e8209b5949a3ad04f65faad73faa50d8)) by [@MQ37](https://github.com/MQ37), closes [#98](https://github.com/apify/actors-mcp-server/issues/98)


## [0.1.28](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.28) (2025-04-22)

### 🐛 Bug Fixes

- Default actors not loaded ([#94](https://github.com/apify/actors-mcp-server/pull/94)) ([fde4c3b](https://github.com/apify/actors-mcp-server/commit/fde4c3b0d66195439d2677d0ac33a08bc77b84cd)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.27](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.27) (2025-04-22)

### 🐛 Bug Fixes

- Move logic to enableAddingActors and enableDefaultActors to constructor ([#90](https://github.com/apify/actors-mcp-server/pull/90)) ([0f44740](https://github.com/apify/actors-mcp-server/commit/0f44740ed3c34a15d938133ac30254afe5d81c57)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.26](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.26) (2025-04-22)

### 🐛 Bug Fixes

- Readme smithery ([#92](https://github.com/apify/actors-mcp-server/pull/92)) ([e585cf3](https://github.com/apify/actors-mcp-server/commit/e585cf394a16aa9891428106d91c443ce9791001)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.25](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.25) (2025-04-21)

### 🐛 Bug Fixes

- Load actors as tools dynamically based on input ([#87](https://github.com/apify/actors-mcp-server/pull/87)) ([5238225](https://github.com/apify/actors-mcp-server/commit/5238225a08094e7959a21c842c4c56cfaae1e8f8)) by [@jirispilka](https://github.com/jirispilka), closes [#88](https://github.com/apify/actors-mcp-server/issues/88)


## [0.1.24](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.24) (2025-04-21)

### 🚀 Features

- Decouple Actor from mcp-server, add ability to call Actorized MCP and load tools ([#59](https://github.com/apify/actors-mcp-server/pull/59)) ([fe8d9c2](https://github.com/apify/actors-mcp-server/commit/fe8d9c22c404eb8a22cdce70feb81ca166eb4f7f)) by [@MQ37](https://github.com/MQ37), closes [#55](https://github.com/apify/actors-mcp-server/issues/55), [#56](https://github.com/apify/actors-mcp-server/issues/56)

### 🐛 Bug Fixes

- Update search tool description ([#82](https://github.com/apify/actors-mcp-server/pull/82)) ([43e6dab](https://github.com/apify/actors-mcp-server/commit/43e6dab1883b5dd4e915f475e2d7f71e892ed0bf)) by [@jirispilka](https://github.com/jirispilka), closes [#78](https://github.com/apify/actors-mcp-server/issues/78)
- Load default Actors for the &#x2F;mcp route ([#86](https://github.com/apify/actors-mcp-server/pull/86)) ([b01561f](https://github.com/apify/actors-mcp-server/commit/b01561fd7dbd8061606b226ee6977403969e7b48)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.23](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.23) (2025-04-16)

### 🐛 Bug Fixes

- Add default Actors in standby mode ([#77](https://github.com/apify/actors-mcp-server/pull/77)) ([4b44e78](https://github.com/apify/actors-mcp-server/commit/4b44e7869549697ff2256a7794e61e3cfec3dd4e)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.22](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.22) (2025-04-16)

### 🐛 Bug Fixes

- Deprecate enableActorAutoLoading in favor of enable-adding-actors, and load tools only if not provided in query parameter ([#63](https://github.com/apify/actors-mcp-server/pull/63)) ([8add54c](https://github.com/apify/actors-mcp-server/commit/8add54ce94952bc23653b1f5c6c568e51589ffa5)) by [@jirispilka](https://github.com/jirispilka), closes [#54](https://github.com/apify/actors-mcp-server/issues/54)
- CI ([#75](https://github.com/apify/actors-mcp-server/pull/75)) ([3433a39](https://github.com/apify/actors-mcp-server/commit/3433a39305f59c7964401a3d68db06cb47bb243a)) by [@jirispilka](https://github.com/jirispilka)
- Add tools with query parameter ([#76](https://github.com/apify/actors-mcp-server/pull/76)) ([dc9a07a](https://github.com/apify/actors-mcp-server/commit/dc9a07a37db076eb9fe064e726cae6e7bdb2bf0f)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.21](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.21) (2025-03-27)

### 🐛 Bug Fixes

- Update README for a localhost configuration ([#52](https://github.com/apify/actors-mcp-server/pull/52)) ([82e8f6c](https://github.com/apify/actors-mcp-server/commit/82e8f6c2c7d1b3284f1c6f6f583caac5eb2973a1)) by [@jirispilka](https://github.com/jirispilka), closes [#51](https://github.com/apify/actors-mcp-server/issues/51)
- Update README.md guide link ([#53](https://github.com/apify/actors-mcp-server/pull/53)) ([cd30df2](https://github.com/apify/actors-mcp-server/commit/cd30df2eed1f87396d3f5a143fdd1bb69a8e00ba)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.20](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.20) (2025-03-21)

### 🚀 Features

- Return run information when MCP server is started in standby mode ([#48](https://github.com/apify/actors-mcp-server/pull/48)) ([880dccb](https://github.com/apify/actors-mcp-server/commit/880dccb812312cfecbe5e5fe55d12b98822d7a05)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.19](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.19) (2025-03-21)

### 🐛 Bug Fixes

- Update readme with correct links ([#47](https://github.com/apify/actors-mcp-server/pull/47)) ([2fe8cde](https://github.com/apify/actors-mcp-server/commit/2fe8cdeb6f50cee88b81b8f8e7b41a97b029c803)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.18](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.18) (2025-03-20)

### 🐛 Bug Fixes

- Truncate properties ([#46](https://github.com/apify/actors-mcp-server/pull/46)) ([3ee4543](https://github.com/apify/actors-mcp-server/commit/3ee4543fd8dde49b72d3323c67c3e25a27ba00ff)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.17](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.17) (2025-03-18)

### 🐛 Bug Fixes

- Tool schema array type infer and nested props ([#45](https://github.com/apify/actors-mcp-server/pull/45)) ([25fd5ad](https://github.com/apify/actors-mcp-server/commit/25fd5ad4cddb31470ff40937b080565442707070)) by [@MQ37](https://github.com/MQ37)


## [0.1.16](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.16) (2025-03-14)

### 🐛 Bug Fixes

- Add enum values and examples to schema property descriptions ([#42](https://github.com/apify/actors-mcp-server/pull/42)) ([e4e5a9e](https://github.com/apify/actors-mcp-server/commit/e4e5a9e0828c3adeb8e6ebbb9a7d1a0987d972b7)) by [@MQ37](https://github.com/MQ37)


## [0.1.15](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.15) (2025-03-13)

### 🐛 Bug Fixes

- InferArrayItemType ([#41](https://github.com/apify/actors-mcp-server/pull/41)) ([64e0955](https://github.com/apify/actors-mcp-server/commit/64e09551a2383bf304e24e96dddff29fa3c50b2f)) by [@MQ37](https://github.com/MQ37)


## [0.1.14](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.14) (2025-03-13)

### 🚀 Features

- Tool-items-type ([#39](https://github.com/apify/actors-mcp-server/pull/39)) ([12344c8](https://github.com/apify/actors-mcp-server/commit/12344c8c68d397caa937684f7082485d6cbf41ad)) by [@MQ37](https://github.com/MQ37)


## [0.1.13](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.13) (2025-03-12)

### 🐛 Bug Fixes

- Update inspector command in readme ([#38](https://github.com/apify/actors-mcp-server/pull/38)) ([4c2323e](https://github.com/apify/actors-mcp-server/commit/4c2323ea3d40fa6742cf59673643d0a9aa8e12ce)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.12](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.12) (2025-03-12)

### 🐛 Bug Fixes

- Rename tool name, sent `notifications&#x2F;tools&#x2F;list_changed` ([#37](https://github.com/apify/actors-mcp-server/pull/37)) ([8a00881](https://github.com/apify/actors-mcp-server/commit/8a00881bd64a13eb5d0bd4cfcbf270bc19570f6b)) by [@jirispilka](https://github.com/jirispilka), closes [#11](https://github.com/apify/actors-mcp-server/issues/11)


## [0.1.11](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.11) (2025-03-06)

### 🐛 Bug Fixes

- Correct readme ([#35](https://github.com/apify/actors-mcp-server/pull/35)) ([9443d86](https://github.com/apify/actors-mcp-server/commit/9443d86aac4db5a1851b664bb2cacd80c38ba429)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.10](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.10) (2025-02-28)

### 🚀 Features

- Update README with a link to relevant blogposts ([#34](https://github.com/apify/actors-mcp-server/pull/34)) ([a7c8ea2](https://github.com/apify/actors-mcp-server/commit/a7c8ea24da243283195822d16b56f135786866f4)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Update README.md ([#33](https://github.com/apify/actors-mcp-server/pull/33)) ([d053c63](https://github.com/apify/actors-mcp-server/commit/d053c6381939e46da7edce409a529fd1581a8143)) by [@RVCA212](https://github.com/RVCA212)

### Deployment

- Dockerfile and Smithery config ([#29](https://github.com/apify/actors-mcp-server/pull/29)) ([dcd1a91](https://github.com/apify/actors-mcp-server/commit/dcd1a91b83521c58e6dd479054687cb717bf88f2)) by [@calclavia](https://github.com/calclavia)


## [0.1.9](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.9) (2025-02-07)

### 🐛 Bug Fixes

- Stdio and SSE example, improve logging ([#32](https://github.com/apify/actors-mcp-server/pull/32)) ([1b1852c](https://github.com/apify/actors-mcp-server/commit/1b1852cdb49c5de3f8dd48a1d9abc5fd28c58b3a)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.8](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.8) (2025-01-31)

### 🐛 Bug Fixes

- Actor auto loading (corret tool-&gt;Actor name conversion) ([#31](https://github.com/apify/actors-mcp-server/pull/31)) ([45073ea](https://github.com/apify/actors-mcp-server/commit/45073ea49f56784cc4e11bed84c01bcb136b2d8e)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.7](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.7) (2025-01-30)

### 🐛 Bug Fixes

- Add internal tools for Actor discovery ([#28](https://github.com/apify/actors-mcp-server/pull/28)) ([193f098](https://github.com/apify/actors-mcp-server/commit/193f0983255d8170c90109d162589e62ec10e340)) by [@jirispilka](https://github.com/jirispilka)
- Update README.md ([#30](https://github.com/apify/actors-mcp-server/pull/30)) ([23bb32e](https://github.com/apify/actors-mcp-server/commit/23bb32e1f2d5b10d3d557de87cb2d97b5e81921b)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.6](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.6) (2025-01-23)

### 🐛 Bug Fixes

- ClientSse example, update README.md ([#27](https://github.com/apify/actors-mcp-server/pull/27)) ([0449700](https://github.com/apify/actors-mcp-server/commit/0449700a55a8d024e2e1260efa68bb9d0dddec75)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.5](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.5) (2025-01-22)

### 🐛 Bug Fixes

- Add log to stdio ([#25](https://github.com/apify/actors-mcp-server/pull/25)) ([b6e58cd](https://github.com/apify/actors-mcp-server/commit/b6e58cd79f36cfcca1f51b843b5af7ae8e519935)) by [@jirispilka](https://github.com/jirispilka)
- Claude desktop img link ([#26](https://github.com/apify/actors-mcp-server/pull/26)) ([6bd3b75](https://github.com/apify/actors-mcp-server/commit/6bd3b75fb8036e57f6e420392f54030345f0f42d)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.4](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.4) (2025-01-22)

### 🐛 Bug Fixes

- Update README.md ([#22](https://github.com/apify/actors-mcp-server/pull/22)) ([094abc9](https://github.com/apify/actors-mcp-server/commit/094abc95e670c338bd7e90b86f256f4153f92c4d)) by [@jirispilka](https://github.com/jirispilka)
- Remove code check from Release ([#23](https://github.com/apify/actors-mcp-server/pull/23)) ([90cafe6](https://github.com/apify/actors-mcp-server/commit/90cafe6e9b84a237d21ea6d33bfd27a0f81ac915)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.3](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.3) (2025-01-21)

### 🚀 Features

- Update README.md with missing image, and a section on how is MCP related to AI Agents ([#11](https://github.com/apify/actors-mcp-server/pull/11)) ([e922033](https://github.com/apify/actors-mcp-server/commit/e9220332d9ccfbd2efdfb95f07f7c7a52fffc92b)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.2](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.2) (2025-01-21)

### 🚀 Features

- Truncate input schema, limit description to 200 characters ([#10](https://github.com/apify/actors-mcp-server/pull/10)) ([a194765](https://github.com/apify/actors-mcp-server/commit/a1947657fd6f7cf557e5ce24a6bbccb97e875733)) by [@jirispilka](https://github.com/jirispilka)


## [0.1.1](https://github.com/apify/actors-mcp-server/releases/tag/v0.1.1) (2025-01-17)

### 🚀 Features

- MCP server implementation ([#1](https://github.com/apify/actors-mcp-server/pull/1)) ([5e2c9f0](https://github.com/apify/actors-mcp-server/commit/5e2c9f06008304257c887dc3c67eb9ddfd32d6cd)) by [@jirispilka](https://github.com/jirispilka)

### 🐛 Bug Fixes

- Update express routes to correctly handle GET and HEAD requests, fix CI ([#5](https://github.com/apify/actors-mcp-server/pull/5)) ([ec6e9b0](https://github.com/apify/actors-mcp-server/commit/ec6e9b0a4657f673b3650a5906fe00e66411d7f1)) by [@jirispilka](https://github.com/jirispilka)
- Correct publishing of npm module ([#6](https://github.com/apify/actors-mcp-server/pull/6)) ([4c953e9](https://github.com/apify/actors-mcp-server/commit/4c953e9fe0c735f1690c8356884dd78d8608979f)) by [@jirispilka](https://github.com/jirispilka)
