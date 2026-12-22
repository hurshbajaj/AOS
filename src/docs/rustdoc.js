const KINDS = ["struct", "enum", "trait", "const", "type", "fn", "impl", "mod"];

function scan(text) {
  const marks = new Array(text.length).fill(0);
  let at = 0;
  let depth = 0;
  while (at < text.length) {
    const ch = text[at];
    const next = text[at + 1];
    if (ch === "/" && next === "/") {
      while (at < text.length && text[at] !== "\n") {
        marks[at] = 1;
        at += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      marks[at] = 1;
      marks[at + 1] = 1;
      at += 2;
      while (at < text.length && !(text[at] === "*" && text[at + 1] === "/")) {
        marks[at] = 1;
        at += 1;
      }
      marks[at] = 1;
      marks[at + 1] = 1;
      at += 2;
      continue;
    }
    if (ch === '"') {
      marks[at] = 2;
      at += 1;
      while (at < text.length && text[at] !== '"') {
        marks[at] = 2;
        at += text[at] === "\\" ? 2 : 1;
      }
      marks[at] = 2;
      at += 1;
      continue;
    }
    if (ch === "'" && /[^A-Za-z_]/.test(text[at - 1] ?? " ")) {
      const close = text.indexOf("'", at + (text[at + 1] === "\\" ? 3 : 2));
      if (close > 0 && close - at <= 4) {
        for (let i = at; i <= close; i += 1) {
          marks[i] = 2;
        }
        at = close + 1;
        continue;
      }
    }
    if (ch === "{" || ch === "(" || ch === "[") {
      depth += 1;
    } else if (ch === "}" || ch === ")" || ch === "]") {
      depth -= 1;
    }
    marks[at] = depth === 0 ? 0 : 3;
    at += 1;
  }
  return marks;
}

function split(text) {
  const marks = scan(text);
  const out = [];
  let depth = 0;
  let start = 0;
  let header = null;
  for (let at = 0; at < text.length; at += 1) {
    if (marks[at] === 1 || marks[at] === 2) {
      continue;
    }
    const ch = text[at];
    if (ch === "{") {
      if (depth === 0) {
        header = text.slice(start, at);
      }
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        out.push({
          header: header.trim(),
          body: text.slice(text.indexOf("{", start) + 1, at),
          source: text.slice(start, at + 1).trim(),
        });
        start = at + 1;
        header = null;
      }
    } else if (ch === ";" && depth === 0) {
      out.push({ header: text.slice(start, at).trim(), body: null, source: text.slice(start, at + 1).trim() });
      start = at + 1;
    }
  }
  return out.filter((block) => block.header);
}

function attributes(header) {
  const derives = [];
  let rest = header;
  const found = [...header.matchAll(/#\[derive\(([^\]]*)\)\]/g)];
  for (const match of found) {
    derives.push(...match[1].split(",").map((name) => name.trim()).filter(Boolean));
  }
  rest = rest.replace(/#\[[^\]]*\]/g, "").trim();
  return { derives, rest };
}

function listOf(body) {
  const marks = scan(body);
  const out = [];
  let depth = 0;
  let start = 0;
  for (let at = 0; at < body.length; at += 1) {
    if (marks[at] === 1 || marks[at] === 2) {
      continue;
    }
    const ch = body[at];
    if (ch === "{" || ch === "(" || ch === "[" || ch === "<") {
      depth += 1;
    } else if (ch === "}" || ch === ")" || ch === "]" || ch === ">") {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      out.push(body.slice(start, at).trim());
      start = at + 1;
    }
  }
  out.push(body.slice(start).trim());
  return out.map((part) => part.replace(/#\[[^\]]*\]/g, "").trim()).filter(Boolean);
}

function fields(body) {
  return listOf(body).map((part) => {
    const match = /^(pub(?:\([^)]*\))?\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([\s\S]+)$/.exec(part);
    if (!match) {
      return { name: part, type: "", open: false };
    }
    return { name: match[2], type: match[3].replace(/\s+/g, " ").trim(), open: Boolean(match[1]) };
  });
}

function variants(body) {
  return listOf(body).map((part) => {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*([\s\S]*)$/.exec(part);
    if (!match) {
      return { name: part, payload: "" };
    }
    const tail = match[2].trim();
    return { name: match[1], payload: tail.startsWith("=") ? "" : tail.replace(/\s+/g, " ") };
  });
}

function signature(header) {
  const tidy = header
    .replace(/\s+/g, " ")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")")
    .replace(/,\s*\)/g, ")")
    .replace(/\s+,/g, ",")
    .trim();
  const open = tidy.indexOf("(");
  if (open < 0) {
    return { name: "", args: [], returns: "", text: tidy };
  }
  const name = /fn\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(tidy)?.[1] ?? "";
  let depth = 0;
  let close = open;
  for (let at = open; at < tidy.length; at += 1) {
    if (tidy[at] === "(") depth += 1;
    if (tidy[at] === ")") {
      depth -= 1;
      if (depth === 0) {
        close = at;
        break;
      }
    }
  }
  const inner = tidy.slice(open + 1, close);
  const args = listOf(inner).map((part) => {
    if (/^&?\s*(mut\s+)?self$/.test(part)) {
      return { name: part, type: "", receiver: true };
    }
    const at = part.indexOf(":");
    if (at < 0) {
      return { name: "", type: part, receiver: false };
    }
    return { name: part.slice(0, at).trim(), type: part.slice(at + 1).trim(), receiver: false };
  });
  const after = tidy.slice(close + 1).trim();
  const returns = after.startsWith("->") ? after.slice(2).replace(/\s*where[\s\S]*$/, "").trim() : "";
  return { name, args, returns, text: tidy };
}

function methods(body, { always = false } = {}) {
  const out = [];
  for (const block of split(body)) {
    const { rest } = attributes(block.header);
    if (!/\bfn\s/.test(rest)) {
      const asConst = /^(pub(?:\([^)]*\))?\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([\s\S]+?)\s*=\s*([\s\S]*)$/.exec(rest);
      if (asConst) {
        const literal = asConst[4].replace(/\s+/g, " ").trim();
        out.push({
          kind: "const",
          name: asConst[2],
          type: asConst[3].replace(/\s+/g, " "),
          value: block.body === null ? literal : `${literal} { ${block.body.replace(/\s+/g, " ").trim()} }`,
          open: always || Boolean(asConst[1]),
        });
      }
      continue;
    }
    const sig = signature(rest.replace(/^(pub(?:\([^)]*\))?\s+)?/, ""));
    out.push({
      kind: "fn",
      name: sig.name,
      args: sig.args,
      returns: sig.returns,
      text: sig.text,
      open: always || /^pub\b/.test(rest),
      provided: block.body !== null,
      body: block.body === null ? null : trimBody(block.body),
    });
  }
  return out;
}

export function trimBody(body) {
  const lines = body.replace(/\t/g, "    ").split("\n");
  while (lines.length && !lines[0].trim()) {
    lines.shift();
  }
  while (lines.length && !lines[lines.length - 1].trim()) {
    lines.pop();
  }
  const indent = lines
    .filter((line) => line.trim())
    .reduce((least, line) => Math.min(least, line.length - line.trimStart().length), Infinity);
  return lines.map((line) => line.slice(Number.isFinite(indent) ? indent : 0)).join("\n");
}

function generics(after) {
  if (!after.startsWith("<")) {
    return { generics: "", rest: after };
  }
  let depth = 0;
  for (let at = 0; at < after.length; at += 1) {
    if (after[at] === "<") depth += 1;
    if (after[at] === ">") {
      depth -= 1;
      if (depth === 0) {
        return { generics: after.slice(0, at + 1), rest: after.slice(at + 1).trim() };
      }
    }
  }
  return { generics: "", rest: after };
}

export function parseModule(name, text) {
  const module = {
    name: name.replace(/\.rs$/, ""),
    uses: [],
    items: [],
    impls: [],
    text,
    lines: text.split("\n").length,
  };
  for (const block of split(text)) {
    const { derives, rest } = attributes(block.header);
    const head = rest.replace(/\s+/g, " ").trim();
    if (head.startsWith("use ")) {
      const path = head.slice(4).trim();
      module.uses.push(block.body === null ? path : `${path}{${block.body.replace(/\s+/g, " ").trim()}}`);
      continue;
    }
    if (/^pub mod\b/.test(head)) {
      const label = head.replace(/^pub mod\s+/, "").trim();
      const inner = block.body === null ? null : parseModule(label, block.body);
      module.items.push({ kind: "mod", name: label, open: true, inner });
      continue;
    }
    const open = /^pub\b/.test(head);
    const bare = head.replace(/^(pub(?:\([^)]*\))?\s+)?/, "");

    const asConst = /^(?:const|static)\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([\s\S]+?)\s*=\s*([\s\S]*)$/.exec(bare);
    if (asConst) {
      module.items.push({
        kind: "const",
        name: asConst[1],
        type: asConst[2].replace(/\s+/g, " "),
        value: asConst[3].replace(/\s+/g, " "),
        source: block.source,
        open,
      });
      continue;
    }

    const asAlias = /^type\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([\s\S]*)$/.exec(bare);
    if (asAlias) {
      module.items.push({ kind: "type", name: asAlias[1], target: asAlias[2].replace(/\s+/g, " "), source: block.source, open });
      continue;
    }

    if (bare.startsWith("struct ")) {
      const after = bare.slice(7).trim();
      const label = /^[A-Za-z_][A-Za-z0-9_]*/.exec(after)?.[0] ?? after;
      const tail = generics(after.slice(label.length).trim());
      const tuple = /^\(([\s\S]*)\)$/.exec(tail.rest.trim());
      module.items.push({
        kind: "struct",
        name: label,
        source: block.source,
        generics: tail.generics,
        derives,
        fields: block.body === null ? [] : fields(block.body),
        tuple: tuple ? listOf(tuple[1]) : null,
        unit: block.body === null && !tuple,
        open,
      });
      continue;
    }

    if (bare.startsWith("enum ")) {
      const after = bare.slice(5).trim();
      const label = /^[A-Za-z_][A-Za-z0-9_]*/.exec(after)?.[0] ?? after;
      const tail = generics(after.slice(label.length).trim());
      module.items.push({
        kind: "enum",
        name: label,
        source: block.source,
        generics: tail.generics,
        derives,
        variants: block.body === null ? [] : variants(block.body),
        open,
      });
      continue;
    }

    if (bare.startsWith("trait ")) {
      const after = bare.slice(6).trim();
      const label = /^[A-Za-z_][A-Za-z0-9_]*/.exec(after)?.[0] ?? after;
      const tail = generics(after.slice(label.length).trim());
      module.items.push({
        kind: "trait",
        name: label,
        source: block.source,
        generics: tail.generics,
        bounds: tail.rest.replace(/^:\s*/, "").trim(),
        methods: block.body === null ? [] : methods(block.body, { always: true }),
        open,
      });
      continue;
    }

    if (/^impl\b/.test(bare)) {
      const tail = generics(bare.slice(4).trim());
      const parts = /^([\s\S]+?)\s+for\s+([\s\S]+)$/.exec(tail.rest);
      module.impls.push({
        kind: "impl",
        source: block.source,
        trait: parts ? parts[1].trim() : null,
        self: (parts ? parts[2] : tail.rest).trim(),
        generics: tail.generics,
        methods: block.body === null ? [] : methods(block.body),
      });
      continue;
    }

    if (/\bfn\s/.test(bare)) {
      const sig = signature(bare);
      module.items.push({
        kind: "fn",
        name: sig.name,
        args: sig.args,
        returns: sig.returns,
        text: sig.text,
        source: block.source,
        open,
        body: block.body === null ? null : trimBody(block.body),
      });
    }
  }
  attach(module);
  return module;
}

function attach(module) {
  for (const impl of module.impls) {
    const target = impl.self.replace(/<[\s\S]*$/, "").trim();
    const item = module.items.find((entry) => entry.name === target);
    if (!item) {
      continue;
    }
    item.impls = item.impls ?? [];
    item.impls.push(impl);
  }
  module.impls = module.impls.filter((impl) => {
    const target = impl.self.replace(/<[\s\S]*$/, "").trim();
    return !module.items.some((entry) => entry.name === target);
  });
}

export function parseCrate(files) {
  const modules = files
    .filter((file) => file.name !== "lib.rs")
    .map((file) => parseModule(file.name, file.text));

  const owners = new Map();
  for (const module of modules) {
    for (const item of module.items) {
      if (item.kind !== "mod") {
        owners.set(item.name, module.name);
      }
    }
  }

  return { modules, owners };
}

export function preludeOf(text) {
  const inner = /pub mod prelude\s*\{([\s\S]*?)\n\}/.exec(text);
  if (!inner) {
    return [];
  }
  const names = new Set();
  for (const match of inner[1].matchAll(/pub use crate::([a-z_]+)::(?:\{([\s\S]*?)\}|([A-Za-z_][A-Za-z0-9_]*))\s*;/g)) {
    const module = match[1];
    const group = match[2] ?? match[3] ?? "";
    for (const name of group.split(",").map((part) => part.trim()).filter(Boolean)) {
      names.add(`${module}::${name}`);
    }
  }
  return [...names];
}

export function indexOf(crate) {
  const rows = [];
  for (const module of crate.modules) {
    rows.push({ kind: "mod", name: module.name, module: module.name, detail: `${module.lines} lines` });
    for (const item of module.items) {
      if (item.kind === "mod") {
        continue;
      }
      rows.push({
        kind: item.kind,
        name: item.name,
        module: module.name,
        detail: detailOf(item),
      });
      for (const impl of item.impls ?? []) {
        for (const method of impl.methods) {
          if (!method.open || method.kind !== "fn") {
            continue;
          }
          rows.push({
            kind: "method",
            name: `${item.name}::${method.name}`,
            module: module.name,
            detail: method.returns ? `-> ${method.returns}` : "",
          });
        }
      }
      for (const method of item.methods ?? []) {
        rows.push({
          kind: "method",
          name: `${item.name}::${method.name}`,
          module: module.name,
          detail: method.returns ? `-> ${method.returns}` : "",
        });
      }
    }
  }
  return rows;
}

function detailOf(item) {
  if (item.kind === "struct") {
    if (item.unit) return "unit struct";
    if (item.tuple) return `${item.tuple.length} positional`;
    return `${item.fields.length} field${item.fields.length === 1 ? "" : "s"}`;
  }
  if (item.kind === "enum") {
    return `${item.variants.length} variant${item.variants.length === 1 ? "" : "s"}`;
  }
  if (item.kind === "trait") {
    const required = item.methods.filter((method) => !method.provided).length;
    return `${item.methods.length} method${item.methods.length === 1 ? "" : "s"}, ${required} required`;
  }
  if (item.kind === "const") {
    return item.type;
  }
  if (item.kind === "fn") {
    return item.returns ? `-> ${item.returns}` : "";
  }
  if (item.kind === "type") {
    return item.target;
  }
  return "";
}

export function callsites(modules, name, limit = 14) {
  const word = new RegExp(`\\b${name}\\b`);
  const out = [];
  for (const module of modules) {
    const lines = module.text?.split("\n") ?? [];
    for (let at = 0; at < lines.length; at += 1) {
      const line = lines[at];
      if (!word.test(line)) {
        continue;
      }
      const trimmed = line.trim();
      if (trimmed.startsWith("use ") || new RegExp(`^(pub )?(struct|enum|trait|const|static|type|fn) ${name}\\b`).test(trimmed)) {
        continue;
      }
      out.push({ module: module.name, line: at + 1, text: trimmed });
      if (out.length >= limit) {
        return out;
      }
    }
  }
  return out;
}

export function mentions(text) {
  const out = new Set();
  for (const match of text.matchAll(/\b([A-Z][A-Za-z0-9_]*)\b/g)) {
    out.add(match[1]);
  }
  return out;
}

export { KINDS };
