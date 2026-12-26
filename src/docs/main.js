import { Sky } from "../profile/sky.js";
import { closeAperture, originOf } from "../aperture.js";
import { ambient, markHandoff } from "../ambient.js";
import { callsites, indexOf, mentions, parseCrate, preludeOf } from "./rustdoc.js";
import { rank } from "./search.js";
import { renderAside, renderItem, renderModule, renderTree } from "./view.js";

const $ = (selector) => document.querySelector(selector);

const where = {
  sky: $("[data-sky]"),
  tree: $("[data-tree]"),
  page: $("[data-page]"),
  aside: $("[data-aside]"),
  find: $("[data-find]"),
  version: $("[data-version]"),
  back: $("[data-back]"),
};

new Sky(where.sky).start();
ambient();

document.body.classList.add("is-arriving");
setTimeout(() => document.body.classList.remove("is-arriving"), 2200);

const cameFrom = (() => {
  try {
    const from = new URL(document.referrer);
    if (from.origin === location.origin && !from.pathname.startsWith("/docs")) {
      return from.pathname + from.search;
    }
  } catch {
  }
  return "/core";
})();

const BACK = { "/core": "Core", "/console": "Console", "/": "Deck", "/profile": "Profile", "/passes": "Range", "/nudge": "Nudge" };
where.back.lastChild.textContent = ` ${BACK[cameFrom] ?? "Back"}`;
where.back.setAttribute("aria-label", `Back to ${BACK[cameFrom] ?? "where you came from"}`);

const ARRIVES = { "/core": "core:enter", "/console": "orbital:enter", "/passes": "passes:enter", "/nudge": "nudge:enter", "/profile": "profile:enter" };

where.back.addEventListener("click", async (event) => {
  const origin = originOf(event.currentTarget);
  const key = ARRIVES[cameFrom];
  if (key) {
    sessionStorage.setItem(key, JSON.stringify(origin));
  }
  markHandoff();
  await closeAperture(origin);
  location.href = cameFrom;
});

const state = {
  crate: { modules: [], owners: new Map() },
  prelude: new Set(),
  examples: [],
  rows: [],
  open: new Set(),
  current: null,
  query: "",
  folded: new Set(),
};

function locate(hash) {
  const trimmed = String(hash ?? "").replace(/^#/, "");
  if (!trimmed) {
    return null;
  }
  const [module, item] = trimmed.split("/");
  return { module, item: item || null };
}

function find(spot) {
  const module = state.crate.modules.find((entry) => entry.name === spot?.module);
  if (!module) {
    return null;
  }
  if (!spot.item) {
    return { module, item: null };
  }
  const item = module.items.find((entry) => entry.name === spot.item);
  return item ? { module, item } : { module, item: null };
}

function neighbours(item, module) {
  const text = [
    JSON.stringify(item.fields ?? []),
    JSON.stringify(item.variants ?? []),
    JSON.stringify(item.methods ?? []),
    JSON.stringify(item.impls ?? []),
    item.type ?? "",
    item.target ?? "",
    item.text ?? "",
  ].join(" ");
  const uses = [...mentions(text)].filter((name) => name !== item.name && state.crate.owners.has(name)).sort();

  const usedBy = [];
  for (const other of state.crate.modules) {
    for (const entry of other.items) {
      if (entry.name === item.name || entry.kind === "mod") {
        continue;
      }
      const body = [
        JSON.stringify(entry.fields ?? []),
        JSON.stringify(entry.variants ?? []),
        JSON.stringify(entry.methods ?? []),
        JSON.stringify(entry.impls ?? []),
        entry.type ?? "",
        entry.target ?? "",
        entry.text ?? "",
      ].join(" ");
      if (new RegExp(`\\b${item.name}\\b`).test(body)) {
        usedBy.push(entry.name);
      }
    }
  }
  const implementors = [];
  if (item.kind === "trait") {
    for (const other of state.crate.modules) {
      for (const entry of other.items) {
        for (const impl of entry.impls ?? []) {
          if (impl.trait?.replace(/<[\s\S]*$/, "").trim() === item.name) {
            implementors.push(entry.name);
          }
        }
      }
      for (const impl of other.impls) {
        if (impl.trait?.replace(/<[\s\S]*$/, "").trim() === item.name) {
          implementors.push(impl.self);
        }
      }
    }
  }

  return { uses, usedBy: [...new Set(usedBy)].sort(), implementors: [...new Set(implementors)].sort(), module };
}

function target(hit) {
  if (hit.item !== undefined) {
    return [hit.module, hit.item];
  }
  if (hit.kind === "mod") {
    return [hit.name, null];
  }
  const name = String(hit.name ?? "");
  return [hit.module, name.includes("::") ? name.split("::")[0] : name];
}

function draw() {
  const held = find(state.current) ?? { module: state.crate.modules[0], item: null };
  if (held.module && !state.folded.has(held.module.name)) {
    state.open.add(held.module.name);
  }

  renderTree(where.tree, {
    modules: state.crate.modules,
    open: state.open,
    current: state.current,
    query: state.query,
    matches: rank(state.rows, state.query),
    onPick: (hit) => go(...target(hit)),
    onFold: (name) => {
      if (state.open.has(name)) {
        state.open.delete(name);
        state.folded.add(name);
      } else {
        state.open.add(name);
        state.folded.delete(name);
      }
      draw();
    },
  });

  if (!held.module) {
    return;
  }

  if (held.item) {
    renderItem(where.page, {
      item: held.item,
      module: held.module,
      owners: state.crate.owners,
      prelude: state.prelude.has(`${held.module.name}::${held.item.name}`),
      callers: callsites(state.crate.modules, held.item.name),
      siblings: held.module.items
        .filter((entry) => entry.open && entry.kind !== "mod" && entry.name !== held.item.name)
        .map((entry) => entry.name),
      ...neighbours(held.item, held.module),
    });
  } else {
    renderModule(where.page, {
      module: held.module,
      owners: state.crate.owners,
      prelude: state.prelude,
      importers: state.crate.modules
        .filter((one) => one.name !== held.module.name && one.uses.some((use) => use.startsWith(`crate::${held.module.name}::`)))
        .map((one) => one.name),
    });
  }
  where.page.scrollTop = 0;

  renderAside(where.aside, {
    crate: state.crate,
    prelude: state.prelude,
    examples: state.examples,
    current: held.item ? { module: held.module.name, item: held.item.name } : null,
    item: held.item,
    module: held.module,
    owners: state.crate.owners,
  });
}

function go(module, item) {
  const next = item ? `${module}/${item}` : String(module);
  if (location.hash.replace(/^#/, "") === next) {
    draw();
    return;
  }
  location.hash = next;
}

addEventListener("hashchange", () => {
  state.current = locate(location.hash);
  state.folded.clear();
  draw();
});

where.find.addEventListener("input", () => {
  state.query = where.find.value;
  draw();
});

where.find.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    where.find.value = "";
    state.query = "";
    where.find.blur();
    draw();
    return;
  }
  if (event.key !== "Enter") {
    return;
  }
  const first = rank(state.rows, state.query)[0];
  if (first) {
    go(...target(first));
  }
});

addEventListener("keydown", (event) => {
  if (event.key !== "/" || event.target === where.find || event.metaKey || event.ctrlKey) {
    return;
  }
  event.preventDefault();
  where.find.focus();
  where.find.select();
});

async function start() {
  const response = await fetch("/api/scripting/crate");
  if (!response.ok) {
    where.page.replaceChildren();
    const note = document.createElement("p");
    note.className = "panel__empty";
    note.textContent = "The contract could not be read off the server.";
    where.page.append(note);
    return;
  }
  const payload = await response.json();
  state.crate = parseCrate(payload.files);
  state.prelude = new Set(preludeOf(payload.files.find((file) => file.name === "lib.rs")?.text ?? ""));
  state.rows = indexOf(state.crate);
  state.examples = payload.examples.map((example) => ({
    name: example.name,
    lines: example.text.split("\n"),
    names: mentions(example.text),
  }));
  where.version.textContent = payload.version ? `aos-sim ${payload.version}` : "aos-sim";
  state.current = locate(location.hash) ?? { module: state.crate.modules[0]?.name, item: null };
  draw();
}

start();
