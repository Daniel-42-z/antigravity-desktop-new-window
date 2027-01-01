import { findMatchingDelimiter, skipTrivia, splitTopLevelObjects } from "./js-scan.mjs";

export const NEW_WINDOW_ARGS = ["--new-window", "--antigravity-new-window"];

function findUniqueMatch(source, pattern) {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  const matches = [...source.matchAll(re)];
  return matches.length === 1 ? matches[0] : null;
}

function findConstantsModuleName(source) {
  const match = findUniqueMatch(
    source,
    /\bconst\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*(['"])\.\/constants\2\s*\)/g,
  );
  return match ? match[1] : null;
}

function findModuleName(source, modulePath) {
  const escaped = modulePath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = findUniqueMatch(
    source,
    new RegExp(`\\bconst\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*require\\(\\s*(['"])${escaped}\\2\\s*\\)`, "g"),
  );
  return match ? match[1] : null;
}

export function applySecondInstancePatch(source) {
  const marker = "/* antigravity-new-window:second-instance */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const listenerMatch = findUniqueMatch(
    source,
    /([A-Za-z_$][\w$]*)\.app\.on\(\s*(['"])second-instance\2\s*,\s*(?:async\s*)?(?:\(\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)(?:\s*,[^)]*)?\)\s*=>|function\s*(?:[A-Za-z_$][\w$]*)?\s*\(\s*([A-Za-z_$][\w$]*)\s*,\s*([A-Za-z_$][\w$]*)(?:\s*,[^)]*)?\))\s*\{/g,
  );
  if (!listenerMatch) {
    return {
      status: "drift",
      reason: "Could not uniquely locate app.on('second-instance', ...) listener in dist/main.js",
      content: source,
    };
  }

  const argvName = listenerMatch[4] || listenerMatch[6];
  const bodyOpenIdx = listenerMatch.index + listenerMatch[0].length - 1;
  const bodyCloseIdx = findMatchingDelimiter(source, bodyOpenIdx, "{", "}");
  if (bodyCloseIdx === -1) {
    return {
      status: "drift",
      reason: "Could not find closing brace for app.on('second-instance', ...) callback in dist/main.js",
      content: source,
    };
  }

  const body = source.slice(bodyOpenIdx + 1, bodyCloseIdx);
  const callMatch = findUniqueMatch(
    body,
    /(?:\(\s*0\s*,\s*([A-Za-z_$][\w$]*)\.showOrCreateWindow\s*\)|([A-Za-z_$][\w$]*)\.showOrCreateWindow|\bshowOrCreateWindow)\s*\(/g,
  );
  if (!callMatch) {
    return {
      status: "drift",
      reason: "Could not uniquely locate showOrCreateWindow(...) call inside second-instance listener in dist/main.js",
      content: source,
    };
  }

  const callOpenParenIdx = callMatch.index + callMatch[0].length - 1;
  const callCloseParenIdx = findMatchingDelimiter(body, callOpenParenIdx, "(", ")");
  if (callCloseParenIdx === -1) {
    return {
      status: "drift",
      reason: "Could not find closing parenthesis for showOrCreateWindow(...) call in dist/main.js",
      content: source,
    };
  }

  const originalCall = body.slice(callMatch.index, callCloseParenIdx + 1);
  const utilsMod = callMatch[1] || callMatch[2] || findModuleName(source, "./utils");
  const lsMod = findModuleName(source, "./languageServer");
  const constantsMod = findConstantsModuleName(source);

  const createWindowExpr = utilsMod
    ? `(0, ${utilsMod}.createWindow)`
    : `require('./utils').createWindow`;
  const lsPortExpr = lsMod
    ? `(0, ${lsMod}.getLsPort)()`
    : `require('./languageServer').getLsPort()`;
  const windowOriginExpr = constantsMod
    ? `${constantsMod}.WINDOW_ORIGIN`
    : `require('./constants').WINDOW_ORIGIN`;

  const replacementCall =
    `(() => { ${marker}` +
    `const __agyProtocol = typeof PROTOCOL === 'string' && PROTOCOL ? PROTOCOL : 'antigravity'; ` +
    `const __agyHasDeepLink = ${argvName}.some((arg) => typeof arg === 'string' && arg.startsWith(\`\${__agyProtocol}://\`)); ` +
    `const __agyHasSshHost = typeof sshHostFromArgs === 'function' ? Boolean(sshHostFromArgs(${argvName})) : ${argvName}.some((arg) => typeof arg === 'string' && arg.startsWith('--ssh-host=') && arg.slice('--ssh-host='.length).trim().length > 0); ` +
    `const __agyWantsNewWindow = !__agyHasDeepLink && !__agyHasSshHost && ${argvName}.some((arg) => arg === '--new-window' || arg === '--antigravity-new-window'); ` +
    `if (__agyWantsNewWindow) { ` +
    `const __agyDevUrl = typeof DEV_URL !== 'undefined' && DEV_URL ? DEV_URL : process.env.DEV_URL; ` +
    `return ${createWindowExpr}(__agyDevUrl ?? \`\${${windowOriginExpr}}:\${${lsPortExpr}}/\`, storageManager, { cascade: true }); ` +
    `} ` +
    `return ${originalCall}; ` +
    `})()`;

  const absCallStart = bodyOpenIdx + 1 + callMatch.index;
  const absCallEnd = bodyOpenIdx + 1 + callCloseParenIdx + 1;
  const updated = source.slice(0, absCallStart) + replacementCall + source.slice(absCallEnd);
  return { status: "applied", content: updated };
}

export function applyTrayNewWindowPatch(source) {
  const marker = "/* antigravity-new-window:tray */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const trayCallMatch = findUniqueMatch(
    source,
    /(?:\(\s*0\s*,\s*([A-Za-z_$][\w$]*)\.createTray\s*\)|([A-Za-z_$][\w$]*)\.createTray|\bcreateTray)\s*\(\s*\[/g,
  );
  if (!trayCallMatch) {
    return {
      status: "drift",
      reason: "Could not uniquely locate createTray([...]) call in dist/main.js",
      content: source,
    };
  }

  const openBracketIdx = trayCallMatch.index + trayCallMatch[0].length - 1;
  const closeBracketIdx = findMatchingDelimiter(source, openBracketIdx, "[", "]");
  if (closeBracketIdx === -1) {
    return {
      status: "drift",
      reason: "Could not find closing bracket for createTray([...]) array in dist/main.js",
      content: source,
    };
  }

  const arrayBody = source.slice(openBracketIdx + 1, closeBracketIdx);
  const objects = splitTopLevelObjects(arrayBody);
  const showOrCreateMatches = objects.filter((obj) => obj.text.includes("showOrCreateWindow"));
  const openLabelMatches = objects.filter((obj) => /\blabel\s*:\s*(?:`Open |['"]Open )/.test(obj.text));
  const candidates = showOrCreateMatches.length > 0 ? showOrCreateMatches : openLabelMatches;

  if (candidates.length !== 1) {
    return {
      status: "drift",
      reason: "Could not uniquely locate 'Open <app>' tray menu item in dist/main.js",
      content: source,
    };
  }

  const targetObj = candidates[0];
  const electronMod = findModuleName(source, "electron");
  const utilsMod = findModuleName(source, "./utils");
  const lsMod = findModuleName(source, "./languageServer");
  const constantsMod = findConstantsModuleName(source);

  const createWindowExpr = utilsMod
    ? `(0, ${utilsMod}.createWindow)`
    : `require('./utils').createWindow`;
  const lsPortExpr = lsMod
    ? `(0, ${lsMod}.getLsPort)()`
    : `require('./languageServer').getLsPort()`;
  const windowOriginExpr = constantsMod
    ? `${constantsMod}.WINDOW_ORIGIN`
    : `require('./constants').WINDOW_ORIGIN`;
  const focusExpr = electronMod
    ? `${electronMod}.app.focus({ steal: true })`
    : `require('electron').app.focus({ steal: true })`;

  const afterObjIdx = skipTrivia(arrayBody, targetObj.end + 1);
  const hasTrailingComma = arrayBody[afterObjIdx] === ",";
  const absInsertIdx = openBracketIdx + 1 + (hasTrailingComma ? afterObjIdx + 1 : targetObj.end + 1);
  const leadingComma = hasTrailingComma ? "" : ",";

  const trayItem =
    `${leadingComma}\n            ${marker}\n` +
    `            {\n` +
    `                label: 'New Window',\n` +
    `                click: () => {\n` +
    `                    const __agyDevUrl = typeof DEV_URL !== 'undefined' && DEV_URL ? DEV_URL : process.env.DEV_URL;\n` +
    `                    ${createWindowExpr}(__agyDevUrl ?? \`\${${windowOriginExpr}}:\${${lsPortExpr}}/\`, storageManager, { cascade: true });\n` +
    `                    ${focusExpr};\n` +
    `                },\n` +
    `            },`;

  const updated = source.slice(0, absInsertIdx) + trayItem + source.slice(absInsertIdx);
  return { status: "applied", content: updated };
}

export function applyIpcWindowNewPatch(source) {
  const marker = "/* antigravity-new-window:ipc-window-new */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const anchorChannels = ["window:close", "window:minimize", "window:maximize"];
  let anchorMatch = null;
  for (const channel of anchorChannels) {
    const escaped = channel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const candidate = findUniqueMatch(
      source,
      new RegExp(`(?:([A-Za-z_$][\\w$]*)\\.)?ipcMain\\.handle\\(\\s*(['"])${escaped}\\2\\s*,`, "g"),
    );
    if (candidate) {
      anchorMatch = candidate;
      break;
    }
  }

  if (!anchorMatch) {
    return {
      status: "drift",
      reason: "Could not uniquely locate window:close/minimize/maximize IPC handler in dist/ipcHandlers.js",
      content: source,
    };
  }

  const openParenIdx = source.indexOf("(", anchorMatch.index);
  const closeParenIdx = findMatchingDelimiter(source, openParenIdx, "(", ")");
  if (closeParenIdx === -1) {
    return {
      status: "drift",
      reason: "Could not find closing parenthesis for IPC handler anchor in dist/ipcHandlers.js",
      content: source,
    };
  }

  let insertIdx = closeParenIdx + 1;
  const afterParenIdx = skipTrivia(source, insertIdx);
  if (source[afterParenIdx] === ";") {
    insertIdx = afterParenIdx + 1;
  }

  const electronMod = anchorMatch[1] || findModuleName(source, "electron");
  const electronExpr = electronMod ? electronMod : `require('electron')`;

  const handler =
    `\n    ${marker}\n` +
    `    ${electronExpr}.ipcMain.handle('window:new', async (event) => {\n` +
    `        const wcvIpc = require('./wcvIpcHandlers');\n` +
    `        const windowBackends = require('./remote/windowBackends');\n` +
    `        const allowed = (0, windowBackends.remoteBackendOf)(event?.sender)\n` +
    `            ? Boolean(event?.senderFrame && event.senderFrame === event.sender.mainFrame)\n` +
    `            : (0, wcvIpc.isAuthorizedHubMainFrameEvent)(event);\n` +
    `        if (!allowed) {\n` +
    `            throw new Error('Unauthorized window:new sender');\n` +
    `        }\n` +
    `        const utils = require('./utils');\n` +
    `        const constants = require('./constants');\n` +
    `        const languageServer = require('./languageServer');\n` +
    `        const targetUrl = process.env.DEV_URL || \`\${constants.WINDOW_ORIGIN}:\${languageServer.getLsPort()}/\`;\n` +
    `        (0, utils.createWindow)(targetUrl, storageManager, { cascade: true });\n` +
    `        ${electronExpr}.app.focus({ steal: true });\n` +
    `        return true;\n` +
    `    });`;

  const updated = source.slice(0, insertIdx) + handler + source.slice(insertIdx);
  return { status: "applied", content: updated };
}

export function applyPreloadWindowMenuPatch(source) {
  const marker = "/* antigravity-new-window:preload-window-menu */";
  if (source.includes(marker)) {
    return { status: "already-applied", content: source };
  }

  const electronMod = findModuleName(source, "electron");
  if (!electronMod) {
    return {
      status: "drift",
      reason: "Could not locate electron require binding in dist/preload.js",
      content: source,
    };
  }

  const injection =
    `\n${marker}\n` +
    `function installWindowMenuNewWindowButton() {\n` +
    `    const g = globalThis;\n` +
    `    if (!g.document || (g.top && g.self && g.top !== g.self)) {\n` +
    `        return;\n` +
    `    }\n` +
    `    const injectIntoWindowMenu = () => {\n` +
    `        const bar = g.document.querySelector('[data-testid="title-menu-bar"]');\n` +
    `        if (!bar) {\n` +
    `            return;\n` +
    `        }\n` +
    `        const items = bar.querySelectorAll('[data-testid="title-menu-bar-item"]');\n` +
    `        let windowMenuItem = null;\n` +
    `        for (const item of items) {\n` +
    `            if ((item.textContent || '').trim() === 'Window') {\n` +
    `                windowMenuItem = item;\n` +
    `                break;\n` +
    `            }\n` +
    `        }\n` +
    `        const container = windowMenuItem?.parentElement;\n` +
    `        if (!container) {\n` +
    `            return;\n` +
    `        }\n` +
    `        const dropdown = container.querySelector('[data-browser-occluder="true"]');\n` +
    `        if (!dropdown || dropdown.querySelector('[data-antigravity-new-window="true"]')) {\n` +
    `            return;\n` +
    `        }\n` +
    `        const firstOption = dropdown.querySelector('[data-testid="title-menu-bar-option"]');\n` +
    `        const firstRow = firstOption?.parentElement;\n` +
    `        if (!firstOption || !firstRow) {\n` +
    `            return;\n` +
    `        }\n` +
    `        const row = g.document.createElement('div');\n` +
    `        const btn = g.document.createElement('button');\n` +
    `        btn.type = 'button';\n` +
    `        btn.setAttribute('data-testid', 'title-menu-bar-option');\n` +
    `        btn.setAttribute('data-antigravity-new-window', 'true');\n` +
    `        btn.className = firstOption.className;\n` +
    `        const labelSpan = g.document.createElement('span');\n` +
    `        labelSpan.textContent = 'New Window';\n` +
    `        const shortcutSpan = g.document.createElement('span');\n` +
    `        shortcutSpan.className = 'ml-4 text-sm opacity-50 font-sans';\n` +
    `        shortcutSpan.textContent = process.platform === 'darwin' ? '\\u2318\\u21E7N' : 'Ctrl+Shift+N';\n` +
    `        btn.appendChild(labelSpan);\n` +
    `        btn.appendChild(shortcutSpan);\n` +
    `        btn.addEventListener('click', (event) => {\n` +
    `            event.stopPropagation();\n` +
    `            void ${electronMod}.ipcRenderer.invoke('window:new').catch(() => undefined);\n` +
    `            g.document.dispatchEvent(new g.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));\n` +
    `        });\n` +
    `        row.appendChild(btn);\n` +
    `        dropdown.insertBefore(row, firstRow);\n` +
    `    };\n` +
    `    const startObserver = () => {\n` +
    `        const target = g.document.documentElement || g.document.body;\n` +
    `        if (!target || typeof g.MutationObserver !== 'function') {\n` +
    `            return;\n` +
    `        }\n` +
    `        injectIntoWindowMenu();\n` +
    `        new g.MutationObserver(() => injectIntoWindowMenu()).observe(target, {\n` +
    `            childList: true,\n` +
    `            subtree: true,\n` +
    `        });\n` +
    `    };\n` +
    `    if (g.document.documentElement) {\n` +
    `        startObserver();\n` +
    `    } else {\n` +
    `        g.document.addEventListener?.('DOMContentLoaded', startObserver, { once: true });\n` +
    `    }\n` +
    `}\n` +
    `installWindowMenuNewWindowButton();`;

  const updated = `${source.trimEnd()}\n${injection}\n`;
  return { status: "applied", content: updated };
}

export const PATCH_DESCRIPTORS = [
  {
    id: "second-instance",
    file: "dist/main.js",
    flag: "enableDesktopAction",
    apply: applySecondInstancePatch,
  },
  {
    id: "tray-new-window",
    file: "dist/main.js",
    flag: "enableTray",
    apply: applyTrayNewWindowPatch,
  },
  {
    id: "ipc-window-new",
    file: "dist/ipcHandlers.js",
    flag: "enableWindowMenu",
    apply: applyIpcWindowNewPatch,
  },
  {
    id: "preload-window-menu",
    file: "dist/preload.js",
    flag: "enableWindowMenu",
    apply: applyPreloadWindowMenuPatch,
  },
];
