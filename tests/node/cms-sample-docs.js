// Prints, as one JSON array, pages the Website Builder can produce: every
// component with its defaults, and with every style option on every device.
// supabase/tests/run-local.sh feeds them to cms_validate_doc(), so a component
// whose output the database would refuse fails the tests, not the owner.
//
//   node tests/node/cms-sample-docs.js
const fs = require("fs");
const path = require("path");
const window = {};
new Function("window", fs.readFileSync(path.join(__dirname, "../../shared/cms-components.js"), "utf8"))(window);
const CMS = window.DisomCMS;
const types = Object.keys(CMS.COMPONENTS);
const docs = [];
docs.push({ v: 1, sections: types.map((t) => CMS.createNode(t)) });
// Every block that can sit inside Columns and Grid, inside one, with a custom text colour.
docs.push({ v: 1, sections: ["columns", "grid"].map((t) => { const n = CMS.createNode(t); n.children = CMS.CHILD_TYPES.map((c) => { const k = CMS.createNode(c, { nested: true }); k.style = { mobile: { ink: "custom", inkColor: "#243b31", hide: true } }; return k; }); return n; }) });
for (const [device] of CMS.DEVICES) {
  const all = types.flatMap((t) => CMS.STYLE_FIELDS.filter((f) => f.options).flatMap((f) => f.options.map((o) => {
      const node = CMS.createNode(t);
      node.name = `${t} ${f.key} ${o}`.slice(0, 80);
      node.hidden = o === "none";
      node.style = { [device]: { [f.key]: o, hide: true, ...(o === "custom" ? { bgColor: "#e9eadf" } : {}) } };
      return node;
    })));
  // A page holds at most 200 sections.
  for (let i = 0; i < all.length; i += 150) {
    docs.push({ v: 1, seo: { title: "Plant care", description: "How to look after your plants.", og_image: "https://example.com/a.jpg", noindex: true }, sections: all.slice(i, i + 150) });
  }
}
console.log(JSON.stringify(docs));
