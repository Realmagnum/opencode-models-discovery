"use strict";

/**
 * Unwraps a `Server.RpcAsync` response envelope (`{ output }` or `{ data: { output } }`).
 * @param {any} res
 * @returns {any}
 */
function unwrapRpcResponse(res) {
  if (!res || !res.ok) {
    throw new Error((res && (res.error || (res.json && res.json.error))) || ("HTTP " + ((res && res.status) || 0)));
  }
  var json = res.json;
  if (!json || typeof json !== "object") {
    return json;
  }
  if (Object.prototype.hasOwnProperty.call(json, "output")) {
    return json.output;
  }
  if (json.data && typeof json.data === "object" && Object.prototype.hasOwnProperty.call(json.data, "output")) {
    return json.data.output;
  }
  return json;
}

/**
 * @param {any} info
 * @returns {boolean}
 */
function isThisPluginInfo(info) {
  if (!info || typeof info !== "object") return false;
  var id = String(info.id || "");
  var pkg = String((info.source && info.source.package) || info.package || "");
  return id === "opencode-models-discovery" || id === "@realmagnum/opencode-models-discovery" || pkg.indexOf("opencode-models-discovery") >= 0;
}

/**
 * @param {any} info
 * @returns {{ version?: string, installType: "package" | "local" | "unknown" }}
 */
function describePluginInstall(info) {
  if (!info || typeof info !== "object") {
    return { installType: "unknown" };
  }
  var src = info.source && typeof info.source === "object" ? info.source : {};
  /** @type {"package" | "local" | "unknown"} */
  var type = src.type === "package" ? "package" : src.type === "local" ? "local" : "unknown";
  return {
    version: typeof info.version === "string" ? info.version : undefined,
    installType: type,
  };
}

/**
 * @param {any} statusData
 * @param {string} providerFilter
 * @param {string} searchQuery
 * @returns {Record<string, any>[]}
 */
function buildModelRows(statusData, providerFilter, searchQuery) {
  var providers = statusData && Array.isArray(statusData.providers) ? statusData.providers : [];
  var q = String(searchQuery || "").trim().toLowerCase();
  /** @type {Record<string, any>[]} */
  var rows = [];
  for (var i = 0; i < providers.length; i++) {
    var p = providers[i];
    if (!p) continue;
    if (providerFilter && providerFilter !== "all" && p.id !== providerFilter) continue;
    var models = Array.isArray(p.models) ? p.models : [];
    for (var j = 0; j < models.length; j++) {
      var m = models[j];
      if (!m) continue;
      var hay = (String(p.id) + " " + String(m.id) + " " + String(m.name || "")).toLowerCase();
      if (q && hay.indexOf(q) < 0) continue;
      var def = m.defaultValues || {};
      var ov = m.override && m.override.patch ? m.override.patch : null;
      var ctx = (ov && ov.limit && ov.limit.context) || (def.limit && def.limit.context) || "";
      var out = (ov && ov.limit && ov.limit.output) || (def.limit && def.limit.output) || "";
      rows.push({
        id: p.id + "/" + m.id,
        providerId: p.id,
        modelId: m.id,
        name: (ov && ov.name) || m.name || m.id,
        context: ctx ? String(ctx) : "—",
        output: out ? String(out) : "—",
        overrideBadge: m.override ? "override" : "",
        _raw: m,
      });
    }
  }
  return rows;
}

/**
 * @param {{ name?: string, context?: string, output?: string, tools?: boolean, reasoning?: boolean }} form
 * @returns {Record<string, any>}
 */
function buildOverridePatch(form) {
  /** @type {Record<string, any>} */
  var patch = {};
  if (typeof form.name === "string" && form.name.trim()) {
    patch.name = form.name.trim();
  }
  /** @type {Record<string, number>} */
  var limit = {};
  var ctxNum = Number(form.context);
  if (form.context && isFinite(ctxNum) && ctxNum > 0) {
    limit.context = Math.round(ctxNum);
  }
  var outNum = Number(form.output);
  if (form.output && isFinite(outNum) && outNum > 0) {
    limit.output = Math.round(outNum);
  }
  if (Object.keys(limit).length > 0) {
    patch.limit = limit;
  }
  if (typeof form.tools === "boolean") {
    patch.capabilities = { tools: form.tools };
  }
  if (typeof form.reasoning === "boolean") {
    patch.reasoning = form.reasoning;
  }
  return patch;
}

module.exports = {
  unwrapRpcResponse: unwrapRpcResponse,
  isThisPluginInfo: isThisPluginInfo,
  describePluginInstall: describePluginInstall,
  buildModelRows: buildModelRows,
  buildOverridePatch: buildOverridePatch,
};
