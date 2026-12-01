// Unit tests for the shared editing engine (shared/editor-engine.js), run in
// plain Node with no browser:   node tests/node/editor-engine.test.js
const fs = require("fs");
const path = require("path");
const window = {};
const load = (f) => new Function("window", fs.readFileSync(path.join(__dirname, "../..", f), "utf8"))(window);
load("shared/cms-components.js");
load("shared/editor-engine.js");
const { createEngine, find } = window.DisomEditor;
const CMS = window.DisomCMS;
let passed = 0;
const check = (cond, what) => { if (!cond) throw new Error(`FAILED: ${what}`); passed += 1; console.log(`  ok - ${what}`); };

(async () => {
  const saves = [];
  const e = createEngine({ CMS, autosaveMs: 0, save: async (doc) => { saves.push(doc); } });
  const events = [];
  e.on("change", (d) => events.push(d));
  e.load({ v: 1, sections: [CMS.createNode("hero"), CMS.createNode("text")] });
  const [heroId, textId] = e.state.doc.sections.map((n) => n.id);
  check(e.state.selected === heroId && !e.state.dirty, "load selects the first section and is clean");
  check(!e.canUndo() && !e.canRedo(), "nothing to undo after loading");

  e.insert(CMS.createNode("faq"));
  check(e.state.doc.sections[1].type === "faq" && e.state.selected === e.state.doc.sections[1].id, "insert goes after the selection and selects the new section");
  check(e.state.dirty && e.canUndo(), "a change makes the document dirty and undoable");

  e.undo();
  check(e.state.doc.sections.length === 2, "undo removes it");
  e.redo();
  check(e.state.doc.sections.length === 3, "redo brings it back");

  e.setProp(heroId, "heading", "H");
  e.setProp(heroId, "heading", "He", { field: "x" });
  e.setProp(heroId, "heading", "Hel", { field: "x" });
  e.undo();
  check(e.find(heroId).node.props.heading === "H", "typing in one field is one undo step");

  e.setProp(textId, "text", "x");
  e.setProp(e.state.doc.sections[1].id, "items.0.q", "Changed?");
  const faq = e.state.doc.sections[1];
  check(faq.props.items.length === 1 && faq.props.items[0].q === "Changed?" && faq.props.items[0].a, "editing one list item keeps the rest of the item");

  e.moveBy(textId, -1);
  check(e.state.doc.sections.map((n) => n.type).join() === "hero,text,faq", "moveBy moves a section up");
  e.duplicate(heroId);
  const copy = e.state.doc.sections[1];
  check(copy.type === "hero" && copy.id !== heroId && e.state.selected === copy.id, "duplicate copies with a new id and selects it");
  e.toggleHidden(copy.id);
  check(e.find(copy.id).node.hidden === true, "hide");
  e.remove(copy.id);
  check(!e.find(copy.id) && e.state.doc.sections.length === 3, "remove");

  e.setStyle(heroId, "mobile", "padTop", "sm");
  e.setStyle(heroId, "mobile", "hide", true);
  check(e.find(heroId).node.style.mobile.padTop === "sm" && e.find(heroId).node.style.mobile.hide === true, "per-device style");
  e.setStyle(heroId, "mobile", "padTop", "");
  e.setStyle(heroId, "mobile", "hide", "");
  check(!e.find(heroId).node.style?.mobile, "clearing a device's last style removes it");

  // Children (columns and grids use them).
  e.change((doc) => { doc.sections.push({ type: "columns", id: "cols1", props: {}, children: [{ type: "heading", id: "inner1", props: { text: "Inside" } }] }); });
  check(find(e.state.doc, "inner1").parent.id === "cols1", "find reaches nested children");
  e.insert(CMS.createNode("button"), 0, "cols1");
  check(e.find("cols1").node.children[0].type === "button", "insert into a container");

  await e.save();
  check(saves.length === 1 && !e.state.dirty, "save hands a copy of the document to the workspace");
  check(e.checks().some((p) => /SEO description/.test(p)), "publish checks report a missing SEO description");
  check(events.length > 10, "every change is announced");
  console.log(`ALL ${passed} EDITOR ENGINE CHECKS PASSED`);
})().catch((error) => { console.error(error.message); process.exit(1); });
