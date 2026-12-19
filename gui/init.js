"use strict";

var plugin = require("@opencode/plugin");
var ui = require("@opencode/ui");
var helpers = require("./rpc-helpers");

var RPC_ID = "opencode-models-discovery";

module.exports = plugin.defineWindow(function (ctx) {
  var Server = ctx.GetService("Server");
  var Servers = ctx.GetService("Servers");
  var Store = ctx.GetService("Store");
  var Dialog = ctx.GetService("Dialog");
  var Toast = ctx.GetService("Toast");
  var I18n = ctx.GetService("I18n");

  /** @type {StoreValue<string>} */
  var selectedServerStore = Store.Value("selected-server", "");
  var changed = ctx.CreateSignal();

  /** @type {{ key: string, name: string, supportsProviderToggle: boolean, pluginVersion?: string }[]} */
  var discoveredServers = [];
  var scanning = false;
  var loading = false;
  var refreshing = false;
  /** @type {string | null} */
  var togglingProvider = null;
  var activeTab = "providers";
  var providerFilter = "all";

  /** @type {any} */
  var statusData = null;
  /** @type {any[]} */
  var providerStates = [];
  /** @type {any[]} */
  var cacheEntries = [];

  /** @type {{ providerId: string, modelId: string, tools: boolean, reasoning: boolean, hasOverride: boolean } | null} */
  var editingTarget = null;

  var searchEditor = ctx.CreateEditor("");
  var nameEditor = ctx.CreateEditor("");
  var contextEditor = ctx.CreateEditor("");
  var outputEditor = ctx.CreateEditor("");

  /**
   * @param {string} method
   * @param {any} [input]
   * @param {string} [serverKey]
   */
  async function callRpc(method, input, serverKey) {
    var opts = serverKey ? { server: serverKey, timeout: 15 } : { timeout: 15 };
    var res = await Server.RpcAsync(RPC_ID, method, input || {}, opts);
    return helpers.unwrapRpcResponse(res);
  }

  function currentServerKey() {
    var saved = selectedServerStore.Get();
    if (saved && discoveredServers.some(function (s) { return s.key === saved; })) {
      return saved;
    }
    var cur = Servers.Current();
    if (cur && discoveredServers.some(function (s) { return s.key === cur; })) {
      return cur;
    }
    return discoveredServers.length > 0 ? discoveredServers[0].key : "";
  }

  function currentServerInfo() {
    var key = currentServerKey();
    return discoveredServers.find(function (s) { return s.key === key; }) || null;
  }

  async function fetchStatus() {
    var key = currentServerKey();
    if (!key) {
      statusData = null;
      providerStates = [];
      cacheEntries = [];
      changed.Fire();
      return;
    }
    loading = true;
    changed.Fire();
    try {
      var results = await Promise.all([
        callRpc("status", { details: true, rawCache: true }, key),
        callRpc("providerList", {}, key).catch(function () { return { providers: [] }; }),
        callRpc("cacheInspect", {}, key).catch(function () { return { entries: [] }; }),
      ]);
      statusData = results[0] || null;
      providerStates = (results[1] && Array.isArray(results[1].providers)) ? results[1].providers : [];
      cacheEntries = (results[2] && Array.isArray(results[2].entries)) ? results[2].entries : [];
    } catch (err) {
      Toast.Error(I18n.T("toast.error"), String(err));
    } finally {
      loading = false;
      changed.Fire();
    }
  }

  async function discoverServers() {
    if (scanning) return;
    scanning = true;
    changed.Fire();
    try {
      var list = Servers.List();
      /** @type {{ key: string, name: string, supportsProviderToggle: boolean, pluginVersion?: string }[]} */
      var found = [];
      for (var i = 0; i < list.length; i++) {
        var srv = list[i];
        if (!srv || !srv.key) continue;
        try {
          await callRpc("status", {}, srv.key);
          var supportsToggle = true;
          try {
            await callRpc("providerList", {}, srv.key);
          } catch (_err) {
            supportsToggle = false;
          }
          var pluginVersion;
          try {
            var pRes = await Server.RequestAsync("GET", "/api/plugin", null, { server: srv.key, timeout: 5 });
            if (pRes.ok && Array.isArray(pRes.json)) {
              var match = pRes.json.find(helpers.isThisPluginInfo);
              if (match) {
                pluginVersion = helpers.describePluginInstall(match).version;
              }
            }
          } catch (_err) {}
          found.push({
            key: srv.key,
            name: srv.name || srv.key,
            supportsProviderToggle: supportsToggle,
            pluginVersion: pluginVersion,
          });
        } catch (_err) {
          // Server does not have opencode-models-discovery installed
        }
      }
      discoveredServers = found;
      if (found.length > 0 && !selectedServerStore.Get()) {
        selectedServerStore.Set(found[0].key);
      }
      await fetchStatus();
    } finally {
      scanning = false;
      changed.Fire();
    }
  }

  /**
   * @param {string} providerId
   * @param {any} model
   */
  function openOverrideDialog(providerId, model) {
    var def = (model && model.defaultValues) || {};
    var ov = model && model.override && model.override.patch ? model.override.patch : {};
    editingTarget = {
      providerId: providerId,
      modelId: model.id,
      tools: typeof (ov.capabilities && ov.capabilities.tools) === "boolean"
        ? ov.capabilities.tools
        : Boolean(def.capabilities && def.capabilities.tools),
      reasoning: typeof ov.reasoning === "boolean" ? ov.reasoning : Boolean(def.reasoning),
      hasOverride: Boolean(model && model.override),
    };
    nameEditor.SetText(String(ov.name || model.name || ""));
    contextEditor.SetText(String((ov.limit && ov.limit.context) || (def.limit && def.limit.context) || ""));
    outputEditor.SetText(String((ov.limit && ov.limit.output) || (def.limit && def.limit.output) || ""));
    changed.Fire();
    Dialog.Open("override-editor");
  }

  ctx.AddSettingsPage({
    id: "models-discovery",
    title: I18n.T("settings.navTitle"),
    description: I18n.T("settings.description"),
    icon: "models",
    renderActions: function (view) {
      return view.Memo(
        "md-actions",
        [refreshing ? "1" : "0", loading ? "1" : "0", currentServerKey()].join(":"),
        function () {
          return ui.row({ gap: 8, align: "center" }, [
            ui.button({
              text: refreshing ? I18n.T("settings.action.refreshing") : I18n.T("settings.action.refresh"),
              size: "small",
              disabled: refreshing || loading || !currentServerKey(),
              onPress: view.Handler(async function () {
                var key = currentServerKey();
                if (!key) return;
                refreshing = true;
                changed.Fire();
                try {
                  var res = await callRpc("refresh", { force: true }, key);
                  Toast.Success(
                    I18n.T("toast.refreshed"),
                    res ? String((res.providers || 0) + " / " + (res.models || 0)) : ""
                  );
                  await fetchStatus();
                } catch (err) {
                  Toast.Error(I18n.T("toast.refreshError"), String(err));
                } finally {
                  refreshing = false;
                  changed.Fire();
                }
              }),
            }),
            ui.button({
              text: I18n.T("settings.action.reload"),
              variant: "outline",
              size: "small",
              disabled: loading || !currentServerKey(),
              onPress: view.Handler(fetchStatus),
            }),
          ]);
        }
      );
    },
    render: function (view) {
      return view.Memo(
        "md-settings",
        [
          changed.Version(),
          selectedServerStore.Version(),
          searchEditor.Version(),
          activeTab,
          providerFilter,
          loading ? "1" : "0",
          scanning ? "1" : "0",
          togglingProvider || "",
        ].join(":"),
        function () {
          var srvInfo = currentServerInfo();
          var serverOptions = discoveredServers.map(function (s) {
            return {
              value: s.key,
              label: s.name + (s.pluginVersion ? " (v" + s.pluginVersion + ")" : ""),
            };
          });

          var children = [];

          // Server selector
          children.push(
            ui.settingsList({}, [
              ui.settingsRow(
                {
                  id: "target-server",
                  title: I18n.T("settings.server.label"),
                  description: discoveredServers.length === 0 ? I18n.T("settings.server.none") : undefined,
                },
                ui.row({ gap: 8, align: "center" }, [
                  discoveredServers.length > 0
                    ? ui.select({
                        value: currentServerKey(),
                        options: serverOptions,
                        onChange: view.Handler(function (ev) {
                          if (ev.value) {
                            selectedServerStore.Set(ev.value);
                            task.spawn(fetchStatus);
                          }
                        }),
                      })
                    : null,
                  ui.button({
                    text: I18n.T("settings.server.rescan"),
                    variant: "outline",
                    size: "small",
                    disabled: scanning,
                    onPress: view.Handler(discoverServers),
                  }),
                ])
              ),
            ])
          );

          if (srvInfo && !srvInfo.supportsProviderToggle) {
            children.push(
              ui.box({ w: "full", pad: 10, radius: 8, fill: "status-warning-bg" }, [
                ui.text(I18n.T("settings.server.legacyWarning"), { size: 12, color: "text-base", wrap: true }),
              ])
            );
          }

          if (!srvInfo) {
            return ui.col({ w: "full", gap: 12 }, children);
          }

          // Tabs
          children.push(
            ui.tabs({
              value: activeTab,
              variant: "underline",
              items: [
                { id: "providers", label: I18n.T("settings.tab.providers") },
                { id: "models", label: I18n.T("settings.tab.models") },
                { id: "cache", label: I18n.T("settings.tab.cache") },
              ],
              onChange: view.Handler(function (ev) {
                if (ev.value) {
                  activeTab = ev.value;
                  changed.Fire();
                }
              }),
            })
          );

          var providersList = (statusData && Array.isArray(statusData.providers)) ? statusData.providers : [];
          var stateById = {};
          for (var i = 0; i < providerStates.length; i++) {
            stateById[providerStates[i].id] = providerStates[i];
          }

          if (activeTab === "providers") {
            if (providersList.length === 0) {
              children.push(ui.text(I18n.T("settings.providers.empty"), { size: 12, color: "text-weak" }));
            } else {
              var rows = providersList.map(function (/** @type {any} */ p) {
                var st = stateById[p.id];
                var enabled = st ? st.enabled !== false : p.enabled !== false;
                return ui.settingsRow(
                  {
                    id: "provider-" + p.id,
                    title: (p.name || p.id) + " (" + p.id + ")",
                    description: I18n.T("settings.providers.modelsCount", { count: p.modelCount || 0 }),
                  },
                  ui.row({ gap: 8, align: "center" }, [
                    ui.button({
                      text: I18n.T("settings.action.clearCache"),
                      variant: "ghost",
                      size: "small",
                      onPress: view.Handler(async function () {
                        try {
                          await callRpc("cacheClear", { providerID: p.id }, srvInfo.key);
                          Toast.Success(I18n.T("toast.cacheCleared"), p.id);
                          await fetchStatus();
                        } catch (err) {
                          Toast.Error(I18n.T("toast.error"), String(err));
                        }
                      }),
                    }),
                    ui.switch({
                      checked: enabled,
                      disabled: !srvInfo.supportsProviderToggle || togglingProvider === p.id,
                      onChange: view.Handler(async function (ev) {
                        togglingProvider = p.id;
                        changed.Fire();
                        try {
                          await callRpc(
                            "providerSetEnabled",
                            { providerID: p.id, enabled: Boolean(ev.checked) },
                            srvInfo.key
                          );
                          await fetchStatus();
                        } catch (err) {
                          Toast.Error(I18n.T("toast.error"), String(err));
                        } finally {
                          togglingProvider = null;
                          changed.Fire();
                        }
                      }),
                    }),
                  ])
                );
              });
              children.push(ui.settingsList({}, rows));
            }
          } else if (activeTab === "models") {
            var filterOptions = [{ value: "all", label: I18n.T("settings.models.allProviders") }].concat(
              providersList.map(function (/** @type {any} */ p) {
                return { value: p.id, label: p.name || p.id };
              })
            );
            var modelRows = helpers.buildModelRows(statusData, providerFilter, searchEditor.Text());

            children.push(
              ui.row({ w: "full", gap: 8, align: "center" }, [
                ui.field({
                  w: 240,
                  editor: searchEditor,
                  placeholder: I18n.T("settings.models.searchPlaceholder"),
                  variant: "filter",
                }),
                ui.select({
                  value: providerFilter,
                  options: filterOptions,
                  onChange: view.Handler(function (ev) {
                    if (ev.value) {
                      providerFilter = ev.value;
                      changed.Fire();
                    }
                  }),
                }),
              ])
            );

            if (modelRows.length === 0) {
              children.push(ui.text(I18n.T("settings.models.empty"), { size: 12, color: "text-weak" }));
            } else {
              children.push(
                ui.table({
                  w: "full",
                  maxH: 380,
                  stickyHeader: true,
                  compact: true,
                  columns: [
                    { key: "providerId", title: "Provider", width: 120 },
                    { key: "modelId", title: "Model ID", width: "full", mono: true },
                    { key: "context", title: "Context", width: 80, align: "end", mono: true },
                    { key: "output", title: "Output", width: 80, align: "end", mono: true },
                    { key: "overrideBadge", title: "Override", width: 80 },
                  ],
                  rows: modelRows,
                  onRowPress: view.Handler(function (ev) {
                    var idx = typeof (/** @type {any} */ (ev)).index === "number" ? (/** @type {any} */ (ev)).index : -1;
                    var row = idx >= 0 ? modelRows[idx] : null;
                    if (row && row._raw) {
                      openOverrideDialog(row.providerId, row._raw);
                    }
                  }),
                })
              );
            }
          } else if (activeTab === "cache") {
            children.push(
              ui.row({ w: "full", justify: "end" }, [
                ui.button({
                  text: I18n.T("settings.action.clearAllCache"),
                  variant: "outline",
                  size: "small",
                  onPress: view.Handler(async function () {
                    try {
                      await callRpc("cacheClear", {}, srvInfo.key);
                      Toast.Success(I18n.T("toast.cacheCleared"));
                      await fetchStatus();
                    } catch (err) {
                      Toast.Error(I18n.T("toast.error"), String(err));
                    }
                  }),
                }),
              ])
            );
            if (cacheEntries.length === 0) {
              children.push(ui.text(I18n.T("settings.cache.empty"), { size: 12, color: "text-weak" }));
            } else {
              children.push(
                ui.table({
                  w: "full",
                  compact: true,
                  rowKey: "providerID",
                  columns: [
                    { key: "providerID", title: "Provider", width: "full" },
                    { key: "status", title: "Status", width: 90 },
                    { key: "modelCount", title: "Models", width: 80, align: "end", mono: true },
                    { key: "ttlSeconds", title: "TTL (s)", width: 80, align: "end", mono: true },
                  ],
                  rows: cacheEntries,
                })
              );
            }
          }

          return ui.col({ w: "full", gap: 12 }, children);
        }
      );
    },
  });

  ctx.AddDialog({
    id: "override-editor",
    title: I18n.T("settings.override.title"),
    size: "medium",
    render: function (view) {
      return view.Memo(
        "md-override-dialog",
        [
          changed.Version(),
          nameEditor.Version(),
          contextEditor.Version(),
          outputEditor.Version(),
          editingTarget ? editingTarget.providerId + ":" + editingTarget.modelId : "",
        ].join(":"),
        function () {
          if (!editingTarget) return ui.box({});
          var target = editingTarget;
          return ui.col({ w: "full", gap: 12 }, [
            ui.text(target.providerId + " / " + target.modelId, { size: 12, mono: true, color: "text-weak" }),
            ui.settingsList({}, [
              ui.settingsRow(
                { id: "ov-name", title: I18n.T("settings.override.name") },
                ui.field({ w: 220, editor: nameEditor })
              ),
              ui.settingsRow(
                { id: "ov-ctx", title: I18n.T("settings.override.context") },
                ui.field({ w: 120, editor: contextEditor, placeholder: "128000" })
              ),
              ui.settingsRow(
                { id: "ov-out", title: I18n.T("settings.override.output") },
                ui.field({ w: 120, editor: outputEditor, placeholder: "16384" })
              ),
              ui.settingsRow(
                { id: "ov-tools", title: I18n.T("settings.override.tools") },
                ui.switch({
                  checked: target.tools,
                  onChange: view.Handler(function (ev) {
                    target.tools = Boolean(ev.checked);
                    changed.Fire();
                  }),
                })
              ),
              ui.settingsRow(
                { id: "ov-reasoning", title: I18n.T("settings.override.reasoning") },
                ui.switch({
                  checked: target.reasoning,
                  onChange: view.Handler(function (ev) {
                    target.reasoning = Boolean(ev.checked);
                    changed.Fire();
                  }),
                })
              ),
            ]),
            ui.row({ w: "full", justify: "between", align: "center" }, [
              target.hasOverride
                ? ui.button({
                    text: I18n.T("settings.override.delete"),
                    variant: "danger",
                    size: "small",
                    onPress: view.Handler(async function () {
                      try {
                        await callRpc(
                          "overrideDelete",
                          { providerID: target.providerId, modelID: target.modelId },
                          currentServerKey()
                        );
                        Toast.Success(I18n.T("toast.overrideDeleted"), target.modelId);
                        Dialog.Close();
                        await fetchStatus();
                      } catch (err) {
                        Toast.Error(I18n.T("toast.error"), String(err));
                      }
                    }),
                  })
                : ui.spacer(),
              ui.row({ gap: 8 }, [
                ui.button({
                  text: I18n.T("settings.override.cancel"),
                  variant: "outline",
                  size: "small",
                  onPress: view.Handler(function () {
                    Dialog.Close();
                  }),
                }),
                ui.button({
                  text: I18n.T("settings.override.save"),
                  variant: "primary",
                  size: "small",
                  onPress: view.Handler(async function () {
                    var patch = helpers.buildOverridePatch({
                      name: nameEditor.Text(),
                      context: contextEditor.Text(),
                      output: outputEditor.Text(),
                      tools: target.tools,
                      reasoning: target.reasoning,
                    });
                    try {
                      await callRpc(
                        "overrideSet",
                        { providerID: target.providerId, modelID: target.modelId, patch: patch, enabled: true },
                        currentServerKey()
                      );
                      Toast.Success(I18n.T("toast.overrideSaved"), target.modelId);
                      Dialog.Close();
                      await fetchStatus();
                    } catch (err) {
                      Toast.Error(I18n.T("toast.error"), String(err));
                    }
                  }),
                }),
              ]),
            ]),
          ]);
        }
      );
    },
  });

  Servers.Changed.Connect(function () {
    task.spawn(discoverServers);
  });

  task.spawn(discoverServers);
});
