import { readFileSync, readdirSync } from "node:fs";
import { install, textOf } from "./dom-shim.mjs";

install();

const { parseCrate, parseModule, preludeOf, indexOf } = await import("../src/docs/rustdoc.js");
const { rank, score } = await import("../src/docs/search.js");
const { code, declaration, renderAside, renderItem, renderModule, renderTree } = await import("../src/docs/view.js");

let failures = 0;
const ok = (label, pass, detail = "") => {
  console.log(`  ${pass ? "ok  " : "FAIL"} ${label}${detail ? `  ${detail}` : ""}`);
  if (!pass) failures += 1;
};

const DIR = new URL("../core/aos-sim/src/", import.meta.url);
const SOURCES = readdirSync(DIR)
  .filter((name) => name.endsWith(".rs"))
  .sort()
  .map((name) => ({ name, text: readFileSync(new URL(name, DIR), "utf8") }));

const crate = parseCrate(SOURCES);
const prelude = new Set(preludeOf(readFileSync(new URL("lib.rs", DIR), "utf8")));
const rows = indexOf(crate);
const module = (name) => crate.modules.find((entry) => entry.name === name);
const item = (where, name) => module(where).items.find((entry) => entry.name === name);

const words = (node) => textOf(node).join(" ");
const flat = (node) => textOf(node).join("");

const find = (node, className, out = []) => {
  for (const child of node.children ?? []) {
    if (child.classList?.contains?.(className)) {
      out.push(child);
    }
    find(child, className, out);
  }
  return out;
};

{
  const vec = item("geom", "Vec3");
  const text = declaration(vec);
  ok("a struct declaration is valid Rust to read",
    text.startsWith("pub struct Vec3 {") && text.includes("    pub x: f64,") && text.endsWith("}"), text.split("\n")[1]);

  const slot = item("algo", "Slot");
  ok("an enum declaration keeps its payloads", declaration(slot).startsWith("pub enum Slot"), declaration(slot).split("\n")[1]);

  const propagator = item("algo", "Propagator");
  const written = declaration(propagator);
  ok("a provided trait method shows a body stand-in", written.includes("fn name(&self) -> String { .. }"));
  ok("and a required one ends in a semicolon", /fn at\([^)]*\) -> Option<\(Teme, Vec3\)>;/.test(written), written);

  ok("a constant declaration carries its value", declaration(item("geom", "MU_EARTH")).includes("398_600.4418"));
}

{
  const root = document.createElement("div");
  root.append(code("fn at(&self, when: Instant) -> Option<Teme>", crate.owners));
  const links = find(root, "docs__link");
  ok("known types in a signature become links", links.length === 2, links.map((node) => node.textContent).join(","));
  ok("and they point at the module that owns them",
    links.map((node) => node.href).sort().join(" ") === "#geom/Teme #time/Instant",
    links.map((node) => node.href).join(" "));

  const bare = document.createElement("div");
  bare.append(code("fn norm(self) -> f64", crate.owners));
  ok("a primitive is not linked anywhere", find(bare, "docs__link").length === 0);
}

{
  const root = document.createElement("div");
  renderItem(root, {
    item: item("geom", "Vec3"),
    module: module("geom"),
    owners: crate.owners,
    prelude: true,
    uses: [],
    usedBy: ["Teme"],
    implementors: [],
  });
  const text = words(root);
  ok("the item page names the type", text.includes("Vec3"));
  ok("it lists every field", find(root, "docs__row").length === 3, String(find(root, "docs__row").length));
  ok("and every method on it", find(root, "docs__method").length === 12, String(find(root, "docs__method").length));
  ok("the prelude is called out", text.includes("in the prelude"));
  ok("derives are shown", find(root, "is-derive").length === 5, String(find(root, "is-derive").length));
  ok("an associated constant keeps its value on screen", flat(root).includes("Self { x: 0.0, y: 0.0, z: 0.0 }"));
}

{
  const root = document.createElement("div");
  const propagator = item("algo", "Propagator");
  renderItem(root, {
    item: propagator,
    module: module("algo"),
    owners: crate.owners,
    prelude: true,
    uses: ["Teme"],
    usedBy: [],
    implementors: ["DefaultPropagator"],
  });
  const text = words(root);
  ok("required and provided are separate headings", text.includes("Required (1)") && text.includes("Provided (2)"));
  ok("a trait method is never labelled private", !text.includes("private"), text.slice(0, 120));
  ok("exactly one method is marked required", find(root, "is-required").length === 1);
  ok("a provided method can be opened to see what it does", find(root, "docs__body").length === 2,
    String(find(root, "docs__body").length));
  ok("and the required one says it has nothing to show", text.includes("Whatever implements this trait writes it."));
  const openable = find(root, "docs__method").filter((node) => node._on?.click);
  ok("a method with a body can be clicked, one without cannot", openable.length === 2, String(openable.length));
  const entry = openable[0].parentNode;
  openable[0]._on.click[0]({});
  ok("opening one marks it open", entry.classList.contains("is-open"));
  openable[0]._on.click[0]({});
  ok("and clicking again closes it", !entry.classList.contains("is-open"));
  ok("implementors are listed", text.includes("Implemented by (1)") && text.includes("DefaultPropagator"));
}

{
  const root = document.createElement("div");
  renderModule(root, { module: module("geom"), owners: crate.owners, prelude });
  const cards = find(root, "docs__card");
  ok("a module page has a card for every item",
    cards.length === module("geom").items.length, `${cards.length} of ${module("geom").items.length}`);
  ok("each card links to its item", cards.every((card) => card.href?.startsWith("#geom/")));
  ok("the headings are grouped by kind",
    find(root, "docs__label").map((node) => node.textContent).join(" | ").includes("Structs (4)"),
    find(root, "docs__label").map((node) => node.textContent).join(" | "));
  ok("imports are shown too", flat(root).includes("use core::f64::consts::PI;"));
}

{
  const root = document.createElement("div");
  renderTree(root, {
    modules: crate.modules,
    open: new Set(["geom"]),
    current: { module: "geom", item: "Vec3" },
    query: "",
    matches: [],
    onPick: () => {},
  });
  ok("every module is in the tree", find(root, "docs__module").length === crate.modules.length);
  ok("the open one shows its leaves", find(root, "is-open").length === 1);
  ok("the current leaf is marked", find(root, "is-current").length === 1);

  let picked = null;
  const searched = document.createElement("div");
  renderTree(searched, {
    modules: crate.modules,
    open: new Set(),
    current: null,
    query: "vec3",
    matches: rank(rows, "vec3"),
    onPick: (hit) => {
      picked = hit;
    },
  });
  const hits = find(searched, "docs__hit");
  ok("a search replaces the tree with hits", hits.length > 0 && find(searched, "docs__module").length === 0);
  hits[0]._on?.click?.[0]?.({});
  ok("and picking one reports it", picked?.name === "Vec3", JSON.stringify(picked));
}

{
  const root = document.createElement("div");
  renderAside(root, { crate, prelude, examples: [], current: null, owners: crate.owners });
  const text = words(root);
  ok("the aside counts the contract", text.includes("Modules") && text.includes("In the prelude"));
  ok("and the counts are the real ones", text.includes(String(crate.modules.length)) && text.includes(String(prelude.size)));

  const withExample = document.createElement("div");
  renderAside(withExample, {
    crate,
    prelude,
    examples: [{ name: "storm_watch.rs", lines: ["let readout = Readout::new();", "let x = 1;"], names: new Set(["Readout"]) }],
    current: { module: "emit", item: "Readout" },
    owners: crate.owners,
  });
  ok("an example that touches the item is quoted", words(withExample).includes("storm_watch.rs"));
  ok("and only the lines that mention it", find(withExample, "docs__example-line").length === 1);

  const without = document.createElement("div");
  renderAside(without, {
    crate,
    prelude,
    examples: [{ name: "storm_watch.rs", lines: ["let x = 1;"], names: new Set(["Band"]) }],
    current: { module: "geom", item: "Vec3" },
    owners: crate.owners,
  });
  ok("and nothing is invented when none does", words(without).includes("No worked example"));
}

{
  ok("an exact name wins", rank(rows, "Vec3")[0].name === "Vec3", rank(rows, "Vec3")[0]?.name);
  ok("a module beats a type that starts the same way", rank(rows, "geom")[0].name === "geom", rank(rows, "geom")[0]?.name);
  ok("a prefix finds the type", rank(rows, "Screen").slice(0, 4).some((row) => row.name === "Screening"));
  ok("a method is reachable by its own name", rank(rows, "cross").some((row) => row.name === "Vec3::cross"));
  ok("letters out of order still match", rank(rows, "grndstn").some((row) => row.name === "GroundStation"),
    rank(rows, "grndstn").slice(0, 3).map((row) => row.name).join(", "));
  ok("case does not matter", rank(rows, "vec3")[0].name === "Vec3");
  ok("nonsense finds nothing", rank(rows, "zzqq").length === 0);
  ok("an empty query is not a search", rank(rows, "   ").length === 0);
  ok("the shorter of two matches comes first",
    score({ name: "Env", kind: "struct" }, "env") > score({ name: "Envelope", kind: "struct" }, "env"));
  ok("results are capped", rank(rows, "e", 10).length === 10);
}

{
  const toy = parseModule("toy.rs", "pub struct Bare;\n");
  const root = document.createElement("div");
  renderItem(root, {
    item: toy.items[0],
    module: toy,
    owners: crate.owners,
    prelude: false,
    uses: [],
    usedBy: [],
    implementors: [],
  });
  ok("a unit struct renders without a field table", find(root, "docs__row").length === 0);
  ok("and says so in its declaration", flat(root).includes("pub struct Bare;"));
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
