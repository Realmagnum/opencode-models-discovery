# Repository Guide & OpenCode Version Matrix

- **OpenCode Desktop `>= 2.6.0` (Rune / Psychoscript)**: active GUI implementation in `gui/` (`gui/plugin.toml`, `gui/init.js`, `gui/rpc-helpers.js`, `gui/locales/*.json`). `package.json` `exports["./gui-experimental"]` points to `./gui/plugin.toml`.
- **OpenCode Desktop `<= 2.5.1` (Electron / SolidJS)**: frozen legacy implementation preserved in `legacy/electron-plugin/`.
- **Coexistence with OpenCode 2.6.4 built-in Gateway Discovery**: OpenCode 2.6.4 ships native `provider.<id>.discovery` (`openai` / `openrouter` / `litellm`). `opencode-models-discovery` remains complementary for specialized enrichers (`llamaswap`, `omniroute`, `aiproxy`, `bifrost`, `vllm`, `ollama`, `lmstudio`), per-model overrides, cache inspection, and multi-server provider toggles.
