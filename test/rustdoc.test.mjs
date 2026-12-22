import { readFileSync, readdirSync } from "node:fs";
import { indexOf, parseCrate, parseModule, preludeOf } from "../src/docs/rustdoc.js";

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
const module = (name) => crate.modules.find((entry) => entry.name === name);
const item = (where, name) => module(where).items.find((entry) => entry.name === name);

{
  const one = parseModule("toy.rs", `
use crate::geom::Vec3;

pub const LIMIT: f64 = 2.5;

#[derive(Clone, Copy, Debug)]
pub struct Pair {
    pub left: f64,
    right: Vec3,
}

pub struct Wrapper(pub f64, Vec3);

pub struct Marker;

pub enum Side {
    Up,
    Down(f64),
    Named { at: f64 },
}

pub type Pairs = Vec<Pair>;

impl Pair {
    pub const ORIGIN: Self = Self { left: 0.0, right: Vec3::ZERO };

    pub fn sum(&self, other: &Pair) -> f64 {
        self.left + other.left
    }

    fn hidden(&self) {}
}

pub trait Rule: Send {
    fn apply(&self, pair: &Pair) -> f64;

    fn name(&self) -> String {
        "rule".into()
    }
}

pub fn widest(pairs: &[Pair]) -> Option<f64> {
    None
}
`);

  ok("imports are collected", one.uses.includes("crate::geom::Vec3"), one.uses.join(", "));
  ok("a grouped import keeps its braces",
    parseModule("x.rs", "use crate::body::{Antenna, Power};\n").uses[0] === "crate::body::{Antenna, Power}",
    parseModule("x.rs", "use crate::body::{Antenna, Power};\n").uses[0]);
  const limit = one.items.find((entry) => entry.name === "LIMIT");
  ok("a constant keeps its type and value", limit.type === "f64" && limit.value === "2.5");

  const pair = one.items.find((entry) => entry.name === "Pair");
  ok("derives are read off the attribute", pair.derives.join(",") === "Clone,Copy,Debug", pair.derives.join(","));
  ok("fields keep their order and types", pair.fields.map((f) => `${f.name}:${f.type}`).join(" ") === "left:f64 right:Vec3");
  ok("and the private one is marked private", pair.fields[0].open === true && pair.fields[1].open === false);

  const wrapper = one.items.find((entry) => entry.name === "Wrapper");
  ok("a tuple struct reads as positional", Array.isArray(wrapper.tuple) && wrapper.tuple.length === 2, JSON.stringify(wrapper.tuple));
  ok("a unit struct has neither", one.items.find((entry) => entry.name === "Marker").unit === true);

  const side = one.items.find((entry) => entry.name === "Side");
  ok("every variant is found", side.variants.map((v) => v.name).join(",") === "Up,Down,Named");
  ok("a payload comes with it", side.variants[1].payload === "(f64)" && side.variants[2].payload.includes("at: f64"), JSON.stringify(side.variants));

  ok("a type alias keeps its target", one.items.find((entry) => entry.name === "Pairs").target === "Vec<Pair>");

  const impl = pair.impls[0];
  ok("an inherent impl is attached to its type", impl.trait === null && impl.methods.length === 3);
  ok("an associated constant is not mistaken for a method", impl.methods[0].kind === "const" && impl.methods[0].name === "ORIGIN");
  ok("a method keeps its return type", impl.methods[1].returns === "f64");
  ok("and the receiver is separated from the arguments", impl.methods[1].args[0].receiver === true && impl.methods[1].args[1].name === "other");
  ok("a private method is marked private", impl.methods[2].open === false);

  const rule = one.items.find((entry) => entry.name === "Rule");
  ok("a trait keeps its supertrait", rule.bounds === "Send");
  ok("required and provided methods are told apart",
    rule.methods[0].provided === false && rule.methods[1].provided === true);

  const widest = one.items.find((entry) => entry.name === "widest");
  ok("a free function is picked up", widest.kind === "fn" && widest.returns === "Option<f64>");
}

{
  const tricky = parseModule("tricky.rs", `
pub const BRACE: &str = "a { b } c";

pub struct Keeps {
    pub tag: &'static str,
}

impl Keeps {
    pub fn pick(&self) -> char {
        '{'
    }

    pub fn split(&self, parts: Vec<(f64, f64)>) -> Option<(f64, f64)> {
        None
    }
}
`);
  ok("a brace inside a string does not close the item", tricky.items.find((e) => e.name === "BRACE").value === '"a { b } c"');
  const keeps = tricky.items.find((entry) => entry.name === "Keeps");
  ok("a lifetime in a field type survives", keeps.fields[0].type === "&'static str", keeps.fields[0].type);
  ok("a brace character literal does not close the impl", keeps.impls[0].methods.length === 2);
  ok("a tuple argument is one argument, not two",
    keeps.impls[0].methods[1].args.length === 2, JSON.stringify(keeps.impls[0].methods[1].args.map((a) => a.name)));
  ok("and a tuple return type stays whole", keeps.impls[0].methods[1].returns === "Option<(f64, f64)>");
}

{
  ok("every source file but lib.rs becomes a module", crate.modules.length === SOURCES.length - 1, String(crate.modules.length));
  ok("the modules are the ones lib.rs declares",
    crate.modules.map((entry) => entry.name).sort().join(",") ===
      [...readFileSync(new URL("lib.rs", DIR), "utf8").matchAll(/pub mod ([a-z_]+);/g)].map((m) => m[1]).sort().join(","));

  const counted = (kind) =>
    crate.modules.reduce((sum, entry) => sum + entry.items.filter((one) => one.kind === kind && one.open).length, 0);
  const inSource = (pattern) =>
    SOURCES.reduce((sum, file) => sum + (file.text.match(pattern)?.length ?? 0), 0);
  ok("no public struct is missed", counted("struct") === inSource(/^pub struct /gm), `${counted("struct")} of ${inSource(/^pub struct /gm)}`);
  ok("nor a public enum", counted("enum") === inSource(/^pub enum /gm), `${counted("enum")} of ${inSource(/^pub enum /gm)}`);
  ok("nor a public trait", counted("trait") === inSource(/^pub trait /gm), `${counted("trait")} of ${inSource(/^pub trait /gm)}`);
  ok("every impl block finds a home",
    crate.modules.every((entry) => entry.impls.length === 0),
    crate.modules.flatMap((entry) => entry.impls.map((one) => one.self)).join(", "));
}

{
  const vec = item("geom", "Vec3");
  ok("Vec3 carries its three components", vec.fields.map((f) => f.name).join("") === "xyz");
  ok("and its derives", vec.derives.includes("Copy") && vec.derives.includes("PartialEq"));
  const names = vec.impls[0].methods.map((m) => m.name);
  ok("its arithmetic is all there", ["dot", "cross", "norm", "unit", "distance", "angle"].every((n) => names.includes(n)), names.join(" "));
  ok("ZERO is an associated constant", vec.impls[0].methods.find((m) => m.name === "ZERO").kind === "const");

  const propagator = item("algo", "Propagator");
  ok("Propagator asks for one method and offers two", propagator.methods.filter((m) => !m.provided).length === 1);
  ok("the required one is at()", propagator.methods.find((m) => !m.provided).name === "at");
  ok("and it returns a position and a velocity",
    propagator.methods.find((m) => m.name === "at").returns === "Option<(Teme, Vec3)>");

  const inline = module("script").items.find((entry) => entry.kind === "mod");
  ok("an inline module is opened, not skipped", inline?.inner?.items.length === 3, String(inline?.inner?.items.length));
}

{
  const prelude = preludeOf(readFileSync(new URL("lib.rs", DIR), "utf8"));
  ok("the prelude is read as module::name pairs", prelude.length > 50, String(prelude.length));
  ok("and every name in it exists in the crate",
    prelude.every((entry) => {
      const [where, name] = entry.split("::");
      return Boolean(module(where)?.items.some((one) => one.name === name));
    }),
    prelude.filter((entry) => {
      const [where, name] = entry.split("::");
      return !module(where)?.items.some((one) => one.name === name);
    }).join(", "));
}

{
  const rows = indexOf(crate);
  ok("the search index covers every module", crate.modules.every((entry) => rows.some((row) => row.kind === "mod" && row.name === entry.name)));
  ok("and reaches methods, not just types", rows.some((row) => row.name === "Vec3::cross"));
  ok("every row knows where it lives", rows.every((row) => row.module));
  ok("the index is big enough to be worth searching", rows.length > 300, String(rows.length));
}

console.log(failures ? `\n${failures} failing` : "\nall good");
process.exitCode = failures ? 1 : 0;
