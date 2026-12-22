import { tokenise } from "../core/highlight.js";

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
};

const GROUPS = [
  ["struct", "Structs"],
  ["enum", "Enums"],
  ["trait", "Traits"],
  ["fn", "Functions"],
  ["const", "Constants"],
  ["type", "Aliases"],
  ["mod", "Modules"],
];

const GLYPH = {
  struct: "S",
  enum: "E",
  trait: "T",
  fn: "f",
  const: "C",
  type: "A",
  mod: "M",
  method: "f",
};

export function code(text, owners, { block = false } = {}) {
  const node = el(block ? "pre" : "code", block ? "docs__block" : "docs__code");
  for (const { kind, text: piece } of tokenise(text)) {
    if (kind === "plain") {
      node.append(piece);
      continue;
    }
    const where = kind === "type" ? owners?.get(piece) : null;
    const span = el(where ? "a" : "span", `t-${kind}`, piece);
    if (where) {
      span.href = `#${where}/${piece}`;
      span.className = `t-${kind} docs__link`;
    }
    node.append(span);
  }
  return node;
}

export function declaration(item) {
  if (item.kind === "struct") {
    const head = `pub struct ${item.name}${item.generics}`;
    if (item.unit) {
      return `${head};`;
    }
    if (item.tuple) {
      return `${head}(${item.tuple.join(", ")});`;
    }
    const body = item.fields
      .map((field) => `    ${field.open ? "pub " : ""}${field.name}: ${field.type},`)
      .join("\n");
    return `${head} {\n${body}\n}`;
  }
  if (item.kind === "enum") {
    const body = item.variants
      .map((variant) => `    ${variant.name}${variant.payload ? ` ${variant.payload}`.replace(" (", "(") : ""},`)
      .join("\n");
    return `pub enum ${item.name}${item.generics} {\n${body}\n}`;
  }
  if (item.kind === "trait") {
    const body = item.methods
      .map((method) => `    ${method.text}${method.provided ? " { .. }" : ";"}`)
      .join("\n");
    return `pub trait ${item.name}${item.generics}${item.bounds ? `: ${item.bounds}` : ""} {\n${body}\n}`;
  }
  if (item.kind === "const") {
    return `pub const ${item.name}: ${item.type} = ${item.value};`;
  }
  if (item.kind === "type") {
    return `pub type ${item.name} = ${item.target};`;
  }
  if (item.kind === "fn") {
    return `pub ${item.text};`;
  }
  return item.name;
}

function label(root, text) {
  root.append(el("h3", "docs__label", text));
}

function rows(root, pairs, owners) {
  const table = el("div", "docs__rows");
  for (const [left, right, tone] of pairs) {
    const row = el("div", `docs__row${tone ? ` is-${tone}` : ""}`);
    row.append(el("span", "docs__row-key", left));
    const value = el("span", "docs__row-value");
    if (typeof right === "string") {
      value.append(code(right, owners));
    } else {
      value.append(right);
    }
    row.append(value);
    table.append(row);
  }
  root.append(table);
}

function bodyOf(body, owners) {
  const hold = el("div", "docs__fold-hold");
  const wrap = el("div");
  const shown = code(body, owners, { block: true });
  shown.classList.add("docs__body");
  wrap.append(shown);
  hold.append(wrap);
  return hold;
}

function methodList(root, list, owners) {
  const wrap = el("div", "docs__methods");
  for (const method of list) {
    const held = el("div", "docs__entry");
    const line = el(method.body ? "button" : "div", "docs__method");
    if (method.body) {
      line.type = "button";
      line.append(el("span", "docs__chev", "›"));
    }
    if (method.kind === "const") {
      line.append(code(`const ${method.name}: ${method.type} = ${method.value};`, owners));
    } else {
      line.append(code(method.text, owners));
    }
    const marks = el("span", "docs__marks");
    if (!method.open) {
      marks.append(el("span", "docs__mark", "private"));
    }
    if (method.provided === false) {
      const need = el("span", "docs__mark is-required", "required");
      need.title = "Required. Whatever implements this trait writes it.";
      need.setAttribute("aria-label", "required");
      marks.append(need);
    }
    if (marks.childElementCount) {
      line.append(marks);
    }
    held.append(line);
    if (method.body) {
      held.append(bodyOf(method.body, owners));
      line.addEventListener("click", () => held.classList.toggle("is-open"));
    } else if (method.provided === false) {
      held.append(el("p", "docs__required", "Required. Whatever implements this trait writes it."));
    }
    wrap.append(held);
  }
  root.append(wrap);
}

export function renderItem(root, { item, module, owners, prelude, usedBy, uses, implementors, siblings, callers }) {
  root.replaceChildren();

  const head = el("header", "docs__head");
  const crumb = el("p", "docs__crumb");
  crumb.append(el("span", "docs__kind", GLYPH[item.kind] ?? "?"));
  const back = el("a", "docs__crumb-link", `Sim::${module.name}`);
  back.href = `#${module.name}`;
  crumb.append(back);
  crumb.append(el("span", "docs__crumb-sep", "::"));
  crumb.append(el("span", "docs__crumb-leaf", item.name));
  head.append(crumb);

  const tags = el("div", "docs__tags");
  tags.append(el("span", "docs__tag", item.kind));
  if (prelude) {
    tags.append(el("span", "docs__tag is-prelude", "in the prelude"));
  }
  if (!item.open) {
    tags.append(el("span", "docs__tag is-shut", "crate-private"));
  }
  for (const derive of item.derives ?? []) {
    tags.append(el("span", "docs__tag is-derive", derive));
  }
  head.append(tags);
  root.append(head);

  root.append(code(declaration(item), owners, { block: true }));

  if (item.kind === "fn" && item.body) {
    label(root, "What it does");
    const shown = code(item.body, owners, { block: true });
    shown.classList.add("docs__source");
    root.append(shown);
  }

  if (item.kind === "struct" && item.fields?.length) {
    label(root, `Fields (${item.fields.length})`);
    rows(root, item.fields.map((field) => [field.name, field.type, field.open ? "" : "shut"]), owners);
  }
  if (item.kind === "struct" && item.tuple?.length) {
    label(root, "Positions");
    rows(root, item.tuple.map((type, at) => [`.${at}`, type.replace(/^pub\s+/, "")]), owners);
  }
  if (item.kind === "enum") {
    label(root, `Variants (${item.variants.length})`);
    rows(root, item.variants.map((variant) => [variant.name, variant.payload || "—"]), owners);
  }
  if (item.kind === "trait") {
    const required = item.methods.filter((method) => !method.provided);
    const provided = item.methods.filter((method) => method.provided);
    if (required.length) {
      label(root, `Required (${required.length})`);
      methodList(root, required, owners);
    }
    if (provided.length) {
      label(root, `Provided (${provided.length})`);
      methodList(root, provided, owners);
    }
  }

  for (const impl of item.impls ?? []) {
    label(root, impl.trait ? `impl ${impl.trait} for ${item.name}` : `Methods (${impl.methods.length})`);
    methodList(root, impl.methods, owners);
  }

  if (implementors?.length) {
    label(root, `Implemented by (${implementors.length})`);
    root.append(linkRow(implementors, owners));
  }

  if (uses?.length) {
    label(root, "Mentions");
    root.append(linkRow(uses, owners));
  }
  if (usedBy?.length) {
    label(root, "Mentioned by");
    root.append(linkRow(usedBy, owners));
  }

  if (callers?.length) {
    label(root, `Used in the crate (${callers.length}${callers.length >= 14 ? "+" : ""})`);
    const wrap = el("div", "docs__sites");
    for (const site of callers) {
      const row = el("a", "docs__site");
      row.href = `#${site.module}`;
      row.append(el("span", "docs__site-where", `${site.module}:${site.line}`));
      row.append(code(site.text, owners));
      wrap.append(row);
    }
    root.append(wrap);
  }

  const spans = [item.source, ...(item.impls ?? []).map((impl) => impl.source)].filter(Boolean);
  if (spans.length) {
    const lines = spans.reduce((sum, span) => sum + span.split("\n").length, 0);
    label(root, `Source (${countOf(lines, "line")})`);
    const shown = code(spans.join("\n\n"), owners, { block: true });
    shown.classList.add("docs__source");
    root.append(shown);
  }

  if (siblings?.length) {
    label(root, `Also in ${module.name}`);
    root.append(linkRow(siblings, owners));
  }
}

const countOf = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

const strip = (line) => line.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\/\/.*$/, "");

function linkRow(names, owners) {
  const wrap = el("div", "docs__chips");
  for (const name of names) {
    const where = owners.get(name);
    const chip = el(where ? "a" : "span", "docs__chip", name);
    if (where) {
      chip.href = `#${where}/${name}`;
    }
    wrap.append(chip);
  }
  return wrap;
}

export function renderModule(root, { module, owners, prelude, importers }) {
  root.replaceChildren();

  const head = el("header", "docs__head");
  const crumb = el("p", "docs__crumb");
  crumb.append(el("span", "docs__kind", "M"));
  crumb.append(el("span", "docs__crumb-leaf", `Sim::${module.name}`));
  head.append(crumb);
  const tags = el("div", "docs__tags");
  tags.append(el("span", "docs__tag", `${module.lines} lines`));
  tags.append(el("span", "docs__tag", `${module.items.filter((item) => item.open).length} public items`));
  head.append(tags);
  root.append(head);

  for (const [kind, title] of GROUPS) {
    const found = module.items.filter((item) => item.kind === kind);
    if (!found.length) {
      continue;
    }
    label(root, `${title} (${found.length})`);
    const list = el("div", "docs__cards");
    for (const item of found) {
      const card = el("a", "docs__card");
      card.href = `#${module.name}/${item.name}`;
      const top = el("div", "docs__card-top");
      top.append(el("span", "docs__kind", GLYPH[kind] ?? "?"));
      top.append(el("span", "docs__card-name", item.name));
      if (prelude.has(`${module.name}::${item.name}`)) {
        top.append(el("span", "docs__tag is-prelude", "prelude"));
      }
      if (!item.open) {
        top.append(el("span", "docs__tag is-shut", "private"));
      }
      card.append(top);
      card.append(el("p", "docs__card-note", noteFor(item)));
      list.append(card);
    }
    root.append(list);
  }

  if (module.uses.length) {
    label(root, `Imports (${module.uses.length})`);
    const wrap = el("div", "docs__imports");
    for (const line of module.uses) {
      wrap.append(code(`use ${line};`, owners));
    }
    root.append(wrap);
  }

  if (importers?.length) {
    label(root, `Imported by (${importers.length})`);
    const wrap = el("div", "docs__chips");
    for (const name of importers) {
      const chip = el("a", "docs__chip", name);
      chip.href = `#${name}`;
      wrap.append(chip);
    }
    root.append(wrap);
  }

  const methods = [];
  for (const item of module.items) {
    for (const method of item.methods ?? []) {
      if (method.kind === "fn") {
        methods.push({ owner: item.name, method });
      }
    }
    for (const impl of item.impls ?? []) {
      for (const method of impl.methods) {
        if (method.open && method.kind === "fn") {
          methods.push({ owner: item.name, method });
        }
      }
    }
  }
  methods.sort((a, b) => a.owner.localeCompare(b.owner) || a.method.name.localeCompare(b.method.name));
  if (methods.length) {
    label(root, `Every method (${methods.length})`);
    const wrap = el("div", "docs__methods");
    for (const { owner, method } of methods) {
      const held = el("div", "docs__entry");
      const line = el(method.body ? "button" : "div", "docs__method");
      if (method.body) {
        line.type = "button";
        line.append(el("span", "docs__chev", "›"));
      }
      const on = el("a", "docs__owner", owner);
      on.href = `#${module.name}/${owner}`;
      line.append(on);
      line.append(code(method.text, owners));
      held.append(line);
      if (method.body) {
        held.append(bodyOf(method.body, owners));
        line.addEventListener("click", (event) => {
          if (event.target === on) {
            return;
          }
          held.classList.toggle("is-open");
        });
      }
      wrap.append(held);
    }
    root.append(wrap);
  }
}

function noteFor(item) {
  if (item.kind === "struct") {
    if (item.unit) return "A marker with no body.";
    if (item.tuple) return `${item.tuple.length} positional field${item.tuple.length === 1 ? "" : "s"}.`;
    const open = item.fields.filter((field) => field.open).length;
    return `${item.fields.length} field${item.fields.length === 1 ? "" : "s"}, ${open} public.`;
  }
  if (item.kind === "enum") {
    const carry = item.variants.filter((variant) => variant.payload).length;
    return `${item.variants.length} variants${carry ? `, ${carry} carrying data` : ""}.`;
  }
  if (item.kind === "trait") {
    const required = item.methods.filter((method) => !method.provided).length;
    return `${required} to implement, ${item.methods.length - required} already written.`;
  }
  if (item.kind === "const") {
    return `${item.type} = ${item.value}`;
  }
  if (item.kind === "type") {
    return item.target;
  }
  if (item.kind === "fn") {
    return item.text.replace(/^fn\s+/, "");
  }
  if (item.kind === "mod") {
    return item.inner ? `${item.inner.items.length} items.` : "A module.";
  }
  return "";
}

export function renderTree(root, { modules, open, current, query, matches, onPick, onFold }) {
  root.replaceChildren();

  if (query) {
    const list = el("div", "docs__hits");
    if (!matches.length) {
      list.append(el("p", "panel__empty", "Nothing in the contract goes by that."));
    }
    for (const hit of matches) {
      const row = el("button", "docs__hit");
      row.type = "button";
      row.append(el("span", "docs__kind", GLYPH[hit.kind] ?? "?"));
      const text = el("span", "docs__hit-text");
      text.append(el("span", "docs__hit-name", hit.name));
      text.append(el("span", "docs__hit-where", hit.module));
      row.append(text);
      row.addEventListener("click", () => onPick(hit));
      list.append(row);
    }
    root.append(list);
    return;
  }

  for (const module of modules) {
    const group = el("div", `docs__group${open.has(module.name) ? " is-open" : ""}`);
    const top = el("button", `docs__module${current?.module === module.name && !current?.item ? " is-current" : ""}`);
    top.type = "button";
    top.setAttribute("aria-expanded", open.has(module.name) ? "true" : "false");
    top.append(el("span", "docs__caret", "\u203a"));
    top.append(el("span", "docs__module-name", module.name));
    top.append(el("span", "docs__module-count", String(module.items.filter((item) => item.open).length)));
    top.addEventListener("click", () => {
      if (open.has(module.name) && current?.module === module.name && !current?.item) {
        onFold(module.name);
        return;
      }
      if (!open.has(module.name)) {
        onFold(module.name);
      }
      onPick({ module: module.name });
    });
    group.append(top);

    const list = el("div", "docs__leaves");
    for (const item of module.items) {
      if (!item.open || item.kind === "mod") {
        continue;
      }
      const leaf = el("button", `docs__leaf${current?.item === item.name && current?.module === module.name ? " is-current" : ""}`);
      leaf.type = "button";
      leaf.append(el("span", "docs__kind", GLYPH[item.kind] ?? "?"));
      leaf.append(el("span", "docs__leaf-name", item.name));
      leaf.addEventListener("click", () => onPick({ module: module.name, item: item.name }));
      list.append(leaf);
    }
    group.append(list);
    root.append(group);
  }
}

export function renderAside(root, { crate, prelude, examples, current, item, module, owners }) {
  root.replaceChildren();

  const head = el("div", "panel__head");
  head.append(el("h2", "panel__title", current?.item ? "This item" : "The crate"));
  root.append(head);

  if (!current?.item) {
    const totals = { struct: 0, enum: 0, trait: 0, fn: 0, const: 0, type: 0 };
    let methods = 0;
    for (const one of crate.modules) {
      for (const entry of one.items) {
        if (entry.open && totals[entry.kind] !== undefined) {
          totals[entry.kind] += 1;
        }
        for (const impl of entry.impls ?? []) {
          methods += impl.methods.filter((method) => method.open).length;
        }
      }
    }
    rows(
      root,
      [
        ["Modules", el("span", "", String(crate.modules.length))],
        ["Structs", el("span", "", String(totals.struct))],
        ["Enums", el("span", "", String(totals.enum))],
        ["Traits", el("span", "", String(totals.trait))],
        ["Free functions", el("span", "", String(totals.fn))],
        ["Methods", el("span", "", String(methods))],
        ["Constants", el("span", "", String(totals.const))],
        ["In the prelude", el("span", "", String(prelude.size))],
      ],
      owners,
    );
    root.append(
      el(
        "p",
        "docs__note",
        "Everything here is read from the crate itself when the page opens. There is no " +
          "generated copy to drift out of date.",
      ),
    );
    return;
  }

  if (item) {
    const plain = (text) => el("span", "", text);
    const facts = [
      ["Kind", plain(item.kind)],
      ["Rust path", plain(`aos_sim::${module.name}::${item.name}`)],
      ["Reach", plain(item.open ? "public" : "crate-private")],
      ["In the prelude", plain(prelude.has(`${module.name}::${item.name}`) ? "yes" : "no")],
    ];
    if (item.derives?.length) {
      facts.push(["Derives", plain(item.derives.join(", "))]);
    }
    if (item.kind === "struct") {
      facts.push(["Fields", plain(item.unit ? "none" : String((item.tuple ?? item.fields).length))]);
      if (!item.unit && !item.tuple) {
        facts.push(["Public fields", plain(String(item.fields.filter((field) => field.open).length))]);
      }
    }
    if (item.kind === "enum") {
      facts.push(["Variants", plain(String(item.variants.length))]);
      facts.push(["Carrying data", plain(String(item.variants.filter((one) => one.payload).length))]);
    }
    if (item.kind === "trait") {
      facts.push(["To implement", plain(String(item.methods.filter((one) => !one.provided).length))]);
      facts.push(["Already written", plain(String(item.methods.filter((one) => one.provided).length))]);
      if (item.bounds) {
        facts.push(["Supertraits", plain(item.bounds)]);
      }
    }
    const inherent = (item.impls ?? []).filter((impl) => !impl.trait);
    if (inherent.length) {
      facts.push(["Methods", plain(String(inherent.reduce((sum, impl) => sum + impl.methods.length, 0)))]);
    }
    if (item.returns) {
      facts.push(["Returns", item.returns]);
    }
    if (item.kind === "const") {
      facts.push(["Type", item.type]);
    }
    const spans = [item.source, ...(item.impls ?? []).map((impl) => impl.source)].filter(Boolean);
    if (spans.length) {
      facts.push(["Source", plain(countOf(spans.reduce((sum, span) => sum + span.split("\n").length, 0), "line"))]);
    }
    rows(root, facts, owners);
  }

  const word = new RegExp(`\\b${current.item}\\b`);
  const hits = examples.filter(
    (example) => example.names.has(current.item) && example.lines.some((line) => word.test(strip(line))),
  );

  label(root, hits.length ? `Worked examples (${hits.length})` : "Worked examples");
  if (!hits.length) {
    root.append(el("p", "panel__empty", "No worked example reaches for this one yet."));
    return;
  }
  for (const example of hits) {
    const card = el("div", "docs__example");
    const top = el("div", "docs__example-top");
    top.append(el("span", "docs__example-name", example.name));
    top.append(
      el("span", "docs__example-count", countOf(example.lines.filter((line) => word.test(strip(line))).length, "line")),
    );
    card.append(top);
    const shown = example.lines
      .map((line, at) => ({ line, at }))
      .filter(({ line }) => word.test(strip(line)))
      .slice(0, 4);
    for (const { line, at } of shown) {
      const row = el("div", "docs__example-line");
      row.append(el("span", "docs__example-no", String(at + 1)));
      row.append(code(line.trim(), owners));
      card.append(row);
    }
    root.append(card);
  }
}
