import { bindings, defineConfig } from "cf/config";

export default defineConfig(({mode}) => ({
  worker: {
    name: "openaimcp-cnb",
    entrypoint: "./src/index.mjs",
    compatibilityDate: "2026-11-01",
    // src/cnb.mjs uses redirect: "error" to refuse following redirects. workerd
    // rejects that option unless this flag is declared, which would break every
    // outbound CNB/agent call at the option-validation stage.
    compatibilityFlags: ["nodejs_compat", "fetch_redirect_error"],
    // Ordinary Worker bindings only; no external secret store or storage.
    env: {
      AUTH_MODE: bindings.secret(),
      MCP_RESOURCE: bindings.secret(),
      CNB_TOKEN: bindings.secret(),
      ENABLE_WRITES: bindings.secret(),
      ...(mode === "development" ? {
        MCP_DEV_TOKEN: bindings.secret(),
      } : {}),
      OAUTH_ISSUER: bindings.secret(),
      OAUTH_JWKS_URL: bindings.secret(),
      OAUTH_SUBJECT: bindings.secret(),
      AGENT_URL: bindings.secret(),
      AGENT_TOKEN: bindings.secret(),
    },
  },
}));
