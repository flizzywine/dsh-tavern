var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};

// tavern-plugin/mods/dice/runtime.js
var runtime_exports = {};
__export(runtime_exports, {
  command: () => command,
  dispose: () => dispose,
  prepare: () => prepare
});
function prepare() {
  return {};
}
function command() {
}
function dispose() {
}

// tavern-plugin/mods/dice/mod.json
var mod_default = {
  format: "dsh-tavern-mod",
  schemaVersion: 5,
  experimental: true,
  activation: "card",
  id: "dsh.dice",
  name: "AI\u68C0\u5B9A",
  packageName: "dsh-tavern-mod-dice",
  version: "2.0.0",
  hostApi: ">=1.0.0 <2.0.0",
  dependencies: [],
  permissions: [],
  coreAssets: [],
  assetKinds: [],
  dataVersion: 1,
  performances: [],
  entry: "plugin.mjs",
  config: {
    version: 1,
    schema: {
      type: "object",
      properties: {
        sound: {
          type: "boolean",
          userAdjustable: true,
          title: "\u9AB0\u5B50\u97F3\u6548"
        },
        rollSound: {
          type: "string",
          maxLength: 48,
          "x-skin-asset": true,
          userAdjustable: false,
          title: "\u63B7\u9AB0\u97F3\u6548"
        },
        dice: {
          type: "object",
          maxProperties: 16,
          propertyNames: {
            pattern: "^[A-Za-z][\\w-]{0,31}$"
          },
          additionalProperties: {
            type: "object",
            additionalProperties: false,
            properties: {
              body: {
                type: "string",
                pattern: "^#[0-9a-fA-F]{6}$"
              },
              ink: {
                type: "string",
                pattern: "^#[0-9a-fA-F]{6}$"
              },
              markInk: {
                type: "string",
                pattern: "^#[0-9a-fA-F]{6}$"
              },
              texture: {
                type: "string",
                maxLength: 48,
                "x-skin-asset": true
              },
              faces: {
                type: "object",
                maxProperties: 100,
                propertyNames: {
                  pattern: "^[0-9]{1,4}$"
                },
                additionalProperties: {
                  type: "string",
                  maxLength: 48,
                  "x-skin-asset": true
                }
              }
            }
          },
          userAdjustable: false,
          title: "\u9AB0\u5B50\u5916\u89C2"
        },
        tones: {
          type: "object",
          additionalProperties: false,
          properties: {
            great: {
              type: "string",
              pattern: "^#[0-9a-fA-F]{6}$"
            },
            good: {
              type: "string",
              pattern: "^#[0-9a-fA-F]{6}$"
            },
            mixed: {
              type: "string",
              pattern: "^#[0-9a-fA-F]{6}$"
            },
            bad: {
              type: "string",
              pattern: "^#[0-9a-fA-F]{6}$"
            },
            terrible: {
              type: "string",
              pattern: "^#[0-9a-fA-F]{6}$"
            }
          },
          userAdjustable: false,
          title: "\u7ED3\u679C\u989C\u8272"
        },
        toneSounds: {
          type: "object",
          additionalProperties: false,
          properties: {
            great: {
              type: "string",
              maxLength: 48,
              "x-skin-asset": true
            },
            good: {
              type: "string",
              maxLength: 48,
              "x-skin-asset": true
            },
            mixed: {
              type: "string",
              maxLength: 48,
              "x-skin-asset": true
            },
            bad: {
              type: "string",
              maxLength: 48,
              "x-skin-asset": true
            },
            terrible: {
              type: "string",
              maxLength: 48,
              "x-skin-asset": true
            }
          },
          userAdjustable: false,
          title: "\u7ED3\u679C\u97F3\u6548"
        },
        result: {
          type: "object",
          additionalProperties: false,
          properties: {
            seal: {
              type: "string",
              enum: [
                "stamp",
                "plain",
                "none"
              ]
            },
            frame: {
              type: "string",
              maxLength: 48,
              "x-skin-asset": true
            },
            card: {
              type: "string",
              enum: [
                "line",
                "ledger"
              ]
            },
            tagColors: {
              type: "object",
              maxProperties: 16,
              propertyNames: {
                maxLength: 24
              },
              additionalProperties: {
                type: "string",
                pattern: "^#[0-9a-fA-F]{6}$"
              }
            }
          },
          userAdjustable: false,
          title: "\u7ED3\u679C\u9875"
        },
        cues: {
          type: "array",
          maxItems: 64,
          items: {
            type: "object",
            additionalProperties: false,
            required: [
              "at"
            ],
            properties: {
              at: {
                type: "string",
                enum: [
                  "declare",
                  "throw",
                  "land",
                  "rest",
                  "count",
                  "drop",
                  "headline",
                  "tier",
                  "ask",
                  "choose",
                  "resolve",
                  "change",
                  "file"
                ]
              },
              action: {
                type: "string",
                minLength: 1,
                maxLength: 40
              },
              outcome: {
                type: "string",
                minLength: 1,
                maxLength: 40
              },
              tone: {
                type: "string",
                enum: [
                  "great",
                  "good",
                  "mixed",
                  "bad",
                  "terrible"
                ]
              },
              look: {
                type: "string",
                minLength: 1,
                maxLength: 40
              },
              mark: {
                type: "boolean"
              },
              state: {
                type: "string",
                enum: [
                  "kept",
                  "dropped",
                  "changed"
                ]
              },
              choice: {
                type: "string",
                minLength: 1,
                maxLength: 80
              },
              effect: {
                type: "string",
                enum: [
                  "shake-1",
                  "shake-2",
                  "shake-3",
                  "flash",
                  "flash-red",
                  "glitch",
                  "shock",
                  "heartbeat",
                  "blackout"
                ]
              },
              sound: {
                type: "string",
                maxLength: 48,
                "x-skin-asset": true
              },
              show: {
                type: "string",
                enum: [
                  "converge"
                ]
              },
              hold: {
                type: "boolean"
              }
            }
          },
          userAdjustable: false,
          title: "\u6548\u679C\u6302\u70B9"
        },
        shows: {
          type: "object",
          additionalProperties: false,
          properties: {
            converge: {
              type: "object",
              additionalProperties: false,
              properties: {
                paper: {
                  type: "string",
                  pattern: "^#[0-9a-fA-F]{6}$"
                },
                ink: {
                  type: "string",
                  pattern: "^#[0-9a-fA-F]{6}$"
                },
                mark: {
                  type: "string",
                  pattern: "^#[0-9a-fA-F]{6}$"
                }
              }
            }
          },
          userAdjustable: false,
          title: "\u6F14\u51FA\u914D\u8272"
        },
        performances: {
          type: "object",
          maxProperties: 32,
          propertyNames: {
            minLength: 1,
            maxLength: 24
          },
          additionalProperties: {
            type: "string",
            maxLength: 48,
            "x-skin-asset": true
          },
          userAdjustable: false,
          title: "\u88C1\u5B9A\u6F14\u51FA"
        },
        performanceAssets: {
          type: "array",
          maxItems: 64,
          items: {
            type: "string",
            maxLength: 48,
            "x-skin-asset": true
          },
          userAdjustable: false,
          title: "\u6F14\u51FA\u7528\u5230\u7684\u76AE\u80A4\u7D20\u6750"
        }
      },
      additionalProperties: false,
      required: [
        "sound",
        "rollSound"
      ]
    },
    defaults: {
      sound: true,
      rollSound: "",
      dice: {},
      tones: {},
      toneSounds: {},
      result: {},
      cues: [],
      shows: {},
      performances: {},
      performanceAssets: []
    }
  },
  preferences: {
    schema: {
      type: "object",
      properties: {},
      additionalProperties: false
    },
    defaults: {}
  },
  prompts: [
    {
      id: "rules",
      model: "foreground",
      tag: "dice",
      slot: "rules.after-core",
      order: 200,
      byteBudget: 2048,
      when: {},
      markdown: "## When to roll\n- Roll only for real uncertainty whose outcomes would split the story; otherwise narrate: let it happen, or let the world say no.\n\n## Follow the result\n- Follow the result; never reroll the same attempt. Failure moves the story on.\n- costly = success at a real price (time, injury, relationship, resource, exposure).\n- Make critical/fumble vivid but in tone.\n- Use hidden for what the character can't know (noticing, lies, hidden danger); narrate only what they perceive, never the number.\n- After a roll, keep writing this turn's story; the narration before and after the roll is one turn.\n\n## Examples\n- Search a quiet study for a diary: no roll, found.\n- Slip in during the guard change: roll hard, fail = alarm.\n- Is she lying? hidden; fail = she looks calm."
    }
  ],
  summary: "\u5728\u5267\u60C5\u9700\u8981\u5224\u5B9A\u65F6\u63B7\u9AB0\u5B50\uFF0C\u5C55\u793A\u5B9E\u9645\u7ED3\u679C\u3002"
};

// tavern-plugin/mods/dice/check-expr.js
var FUNCTIONS = Object.freeze({
  // count(list, face) - how many entries equal face; count(list) - how many are truthy
  count: (list, face) => asList(list, "count").filter((value) => face === void 0 ? Boolean(value) : value === face).length,
  // sum(list or keyed resource) - the total of its numbers
  sum: (value) => asList(value, "sum").reduce((total, item) => total + asNumber(item, "sum"), 0),
  len: (value) => asList(value, "len").length,
  max: (...values) => Math.max(...values.map((value) => asNumber(value, "max"))),
  min: (...values) => Math.min(...values.map((value) => asNumber(value, "min"))),
  abs: (value) => Math.abs(asNumber(value, "abs")),
  floor: (value) => Math.floor(asNumber(value, "floor")),
  ceil: (value) => Math.ceil(asNumber(value, "ceil")),
  clamp: (value, low, high) => Math.min(asNumber(high, "clamp"), Math.max(asNumber(low, "clamp"), asNumber(value, "clamp"))),
  has: (list, value) => asList(list, "has").includes(value),
  // get(map, key, fallback) - an entry of a map whose entries are not fixed, or fallback when it has none
  get: (map, key, fallback) => map && typeof map === "object" && !Array.isArray(map) && Object.hasOwn(map, key) ? map[key] : fallback,
  // join(a, b, ...) - the values as one text (an entry name made of parts)
  join: (...values) => values.map((value) => String(value)).join(""),
  // union(a, b, ...) - the entries of the lists in order, each once (a map's entry names: union(keys(m), keys(n)))
  union: (...lists) => [...new Set(lists.flatMap((list) => asList(list, "union")))],
  // keys(map) - the entry names of a map, e.g. for each: over entries that are not fixed
  keys: (map) => map && typeof map === "object" && !Array.isArray(map) ? Object.keys(map) : (() => {
    throw new Error("keys() needs a map");
  })(),
  // range(n) - 0, 1, ..., n-1: the positions of a list, e.g. each: "range(len(d))" reads d[key] die by die
  range: (n) => {
    const count = asNumber(n, "range");
    if (!Number.isInteger(count) || count < 0 || count > 1e3) throw new Error("range() needs a whole number 0-1000");
    return Array.from({ length: count }, (_, index) => index);
  },
  // slice(list, start, end) - the entries from start up to before end, e.g. count(slice(d, 0, key + 1), d[key]) is the how-manieth time this face came up
  slice: (list, start, end) => asList(list, "slice").slice(asNumber(start, "slice"), end === void 0 ? void 0 : asNumber(end, "slice")),
  // read(group) - a dice group read the way its rules say (dice.<group>.read: sum, highest, lowest or a count); the
  // scope answers it (rules-engine.js), so it is only known where an action's dice are
  read: () => {
    throw new Error("read() reads a dice group of this action that has read");
  }
});
var MAX_FORMULA_LENGTH = 2e3;
var MAX_FORMULA_DEPTH = 40;
var FORMULA_FUNCTIONS = Object.freeze(Object.keys(FUNCTIONS));
function asList(value, name2) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === "object") return Object.values(value);
  throw new Error(name2 + "() needs a list");
}
function asNumber(value, name2) {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(name2 + " needs a number, got " + JSON.stringify(value));
  return value;
}
var TOKEN = /\s*(?:(\d+(?:\.\d+)?)|'([^']*)'|([A-Za-z_\u4e00-\u9fff][\w\u4e00-\u9fff]*)|(==|!=|<=|>=|&&|\|\||[-+*/%<>!?:(),[\].]))/y;
function tokenize(source) {
  const tokens = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < source.length) {
    if (!source.slice(TOKEN.lastIndex).trim()) break;
    const at2 = TOKEN.lastIndex, match = TOKEN.exec(source);
    if (!match) throw new Error("unexpected text at " + at2 + ": " + source.slice(at2, at2 + 12));
    if (match[1] !== void 0) tokens.push({ kind: "num", value: Number(match[1]) });
    else if (match[2] !== void 0) tokens.push({ kind: "str", value: match[2] });
    else if (match[3] !== void 0) {
      const word = match[3];
      tokens.push(word === "and" ? { kind: "op", value: "&&" } : word === "or" ? { kind: "op", value: "||" } : word === "not" ? { kind: "op", value: "!" } : word === "true" || word === "false" ? { kind: "lit", value: word === "true" } : word === "null" ? { kind: "lit", value: null } : { kind: "id", value: word });
    } else tokens.push({ kind: "op", value: match[4] });
  }
  return tokens;
}
var BINARY = [["||"], ["&&"], ["==", "!="], ["<", "<=", ">", ">="], ["+", "-"], ["*", "/", "%"]];
function parseFormula(source) {
  if (typeof source === "number" || typeof source === "boolean") return { n: "lit", v: source };
  if (typeof source !== "string" || !source.trim()) throw new Error("a formula must be non-empty text or a number");
  if (source.length > MAX_FORMULA_LENGTH) throw new Error("a formula is at most " + MAX_FORMULA_LENGTH + " characters");
  const tokens = tokenize(source);
  let at2 = 0, depth = 0;
  const peek = () => tokens[at2], next = () => tokens[at2++];
  const isOp = (value) => peek()?.kind === "op" && peek().value === value;
  const expect = (value) => {
    if (!isOp(value)) throw new Error("expected " + value + " in " + source);
    at2++;
  };
  function conditional() {
    if (++depth > MAX_FORMULA_DEPTH) throw new Error("a formula nests at most " + MAX_FORMULA_DEPTH + " levels: " + source);
    const test = binary(0);
    if (!isOp("?")) {
      depth--;
      return test;
    }
    at2++;
    const yes = conditional();
    expect(":");
    const node = { n: "if", c: test, a: yes, b: conditional() };
    depth--;
    return node;
  }
  function binary(level) {
    if (level === BINARY.length) return unary();
    let left = binary(level + 1);
    while (peek()?.kind === "op" && BINARY[level].includes(peek().value)) left = { n: "bin", op: next().value, a: left, b: binary(level + 1) };
    return left;
  }
  function unary() {
    if (isOp("!") || isOp("-")) return { n: "un", op: next().value, a: unary() };
    return postfix(primary());
  }
  function postfix(node) {
    for (; ; ) {
      if (isOp("[")) {
        at2++;
        const key = conditional();
        expect("]");
        node = { n: "idx", o: node, k: key };
      } else if (isOp(".")) {
        at2++;
        const name2 = next();
        if (name2?.kind !== "id") throw new Error("expected a name after . in " + source);
        node = { n: "attr", o: node, k: name2.value };
      } else return node;
    }
  }
  function primary() {
    const token = next();
    if (!token) throw new Error("formula ends early: " + source);
    if (token.kind === "num" || token.kind === "str" || token.kind === "lit") return { n: "lit", v: token.value };
    if (token.kind === "id") {
      if (!isOp("(")) return { n: "id", v: token.value };
      at2++;
      if (!Object.hasOwn(FUNCTIONS, token.value)) throw new Error("unknown function " + token.value + "(); known: " + FORMULA_FUNCTIONS.join(", "));
      const args = [];
      if (!isOp(")")) {
        args.push(conditional());
        while (isOp(",")) {
          at2++;
          args.push(conditional());
        }
      }
      expect(")");
      return { n: "call", f: token.value, args };
    }
    if (token.value === "(") {
      const inner = conditional();
      expect(")");
      return inner;
    }
    throw new Error("unexpected " + token.value + " in " + source);
  }
  const tree = conditional();
  if (at2 < tokens.length) throw new Error("unexpected " + tokens[at2].value + " in " + source);
  return tree;
}
function formulaNames(tree, names = /* @__PURE__ */ new Set()) {
  if (tree.n === "id") names.add(tree.v);
  for (const child of [tree.a, tree.b, tree.c, tree.o, tree.k, ...tree.args || []]) if (child && typeof child === "object") formulaNames(child, names);
  return names;
}
function evaluate(tree, scope) {
  switch (tree.n) {
    case "lit":
      return tree.v;
    case "id":
      return scope.get(tree.v);
    case "un": {
      const value = evaluate(tree.a, scope);
      return tree.op === "!" ? !value : -asNumber(value, "-");
    }
    case "if":
      return evaluate(tree.c, scope) ? evaluate(tree.a, scope) : evaluate(tree.b, scope);
    case "call":
      if (tree.f === "read") return scope.read ? scope.read(tree.args[0]) : FUNCTIONS.read();
      return FUNCTIONS[tree.f](...tree.args.map((arg) => evaluate(arg, scope)));
    case "idx": {
      const object = evaluate(tree.o, scope), key = evaluate(tree.k, scope);
      if (Array.isArray(object)) return object[asNumber(key, "[]")];
      if (object && typeof object === "object" && Object.hasOwn(object, key)) return object[key];
      throw new Error("no entry " + JSON.stringify(key));
    }
    case "attr": {
      if (tree.o.n !== "id") throw new Error("." + tree.k + " reads an option of a named choice or parameter");
      return scope.attr(tree.o.v, tree.k);
    }
    case "bin": {
      if (tree.op === "&&") return evaluate(tree.a, scope) ? evaluate(tree.b, scope) : false;
      if (tree.op === "||") {
        const left = evaluate(tree.a, scope);
        return left ? left : evaluate(tree.b, scope);
      }
      const a = evaluate(tree.a, scope), b = evaluate(tree.b, scope);
      if (tree.op === "==") return a === b;
      if (tree.op === "!=") return a !== b;
      const x = asNumber(a, tree.op), y = asNumber(b, tree.op);
      switch (tree.op) {
        case "<":
          return x < y;
        case "<=":
          return x <= y;
        case ">":
          return x > y;
        case ">=":
          return x >= y;
        case "+":
          return x + y;
        case "-":
          return x - y;
        case "*":
          return x * y;
        case "/":
          if (y === 0) throw new Error("division by zero");
          return x / y;
        case "%":
          if (y === 0) throw new Error("division by zero");
          return x % y;
      }
    }
  }
  throw new Error("bad formula node");
}

// tavern-plugin/mods/dice/check-engine.js
var CHECK_SHOWS = Object.freeze(["converge"]);
function seededDraw(seed) {
  let a = seed >>> 0;
  return function draw(sides) {
    a = a + 1831565813 >>> 0;
    let t = a;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return 1 + Math.floor(((t ^ t >>> 14) >>> 0) / 4294967296 * sides);
  };
}

// tavern-plugin/mods/dice/rules-engine.js
var RULES_FORMAT = "dsh-rules";
var AWAITING_STOP = "\u628A\u8FD9\u4E9B\u9009\u9879\u7528\u5E73\u5E38\u7684\u8BDD\u544A\u8BC9\u73A9\u5BB6\uFF0C\u7136\u540E\u505C\u7B14\u7B49\u4ED6\u9009\uFF1B\u4E0D\u8981\u66FF\u4ED6\u9009\u3002";
var AWAITING_STOP_GM = "\u628A\u8FD9\u4E9B\u9009\u9879\u548C\u6807\u7740 by gm \u7684\u6761\u4EF6\u7528\u5E73\u5E38\u7684\u8BDD\u544A\u8BC9\u73A9\u5BB6\uFF0C\u7136\u540E\u505C\u7B14\u7B49\u4ED6\u9009\uFF1B\u4E0D\u8981\u66FF\u4ED6\u9009\u3002\u4ED6\u56DE\u590D\u540E\u7528 op=choose \u4EA4\u4E0A\u4ED6\u7684\u9009\u62E9\uFF0Cby gm \u7684\u6761\u4EF6\u7531\u4F60\u7167\u4ED6\u7684\u56DE\u590D\u548C\u6545\u4E8B\u5224\u65AD\u540E\u4E00\u8D77\u4EA4\u4E0A\u3002";
var awaitingStopTeammate = (who) => "\u8FD9\u662F" + who + "\u81EA\u5DF1\u7684\u9009\u62E9\uFF0C\u4E0D\u95EE\u73A9\u5BB6\uFF1A\u770B\u6E05\u9AB0\u9762\u548C\u6BCF\u4E2A\u53D6\u503C\u6362\u6765\u4EC0\u4E48\uFF08preview\uFF09\uFF0C\u6309" + who + "\u7684\u6027\u683C\u548C\u5904\u5883\uFF0C\u5728\u8FD9\u6761\u56DE\u590D\u91CC\u63A5\u7740\u7528 op=choose \u66FF" + who + "\u4EA4\u4E0A\uFF08\u6807\u7740 by gm \u7684\u6761\u4EF6\u7167\u6545\u4E8B\u5224\u65AD\u4E00\u8D77\u4EA4\u4E0A\uFF09\uFF0C\u518D\u7167\u7ED3\u679C\u5F80\u4E0B\u5199\u3002";
var NAME = /^[A-Za-z_\u4e00-\u9fff][\w\u4e00-\u9fff]*$/;
var MAX_RULES_BYTES = 256 * 1024;
var FORBIDDEN_SEGMENTS = /* @__PURE__ */ new Set(["schema", "display_data", "delta_data", "__proto__", "prototype", "constructor"]);
var ITEM_KINDS = "int, options, table, set, pick, keyOf, among, text or type boolean";
var TONES = Object.freeze(["great", "good", "mixed", "bad", "terrible"]);
var NEEDS = [">=", ">", "<=", "<", "=="];
var READS = ["sum", "highest", "lowest"];
var FOLDS = ["sum", "max", "min"];
var LOOK = /^[A-Za-z][\w-]{0,31}$/;
var READ = Symbol("read");
function fail(path, message) {
  throw new Error(path + ": " + message);
}
function formula(path, source) {
  try {
    return parseFormula(source);
  } catch (error) {
    fail(path, error.message);
  }
}
var optionalFormula = (path, source) => source === void 0 || source === null ? null : formula(path, source);
function text(path, value, optional) {
  if (optional && value === void 0) return void 0;
  if (typeof value !== "string" || !value.trim()) fail(path, "must be non-empty text");
  return value;
}
function secrecy(path, value, internal) {
  const secret = value === void 0 || value === false ? false : value === true || value === "unlisted" ? value : fail(path, 'must be true or "unlisted"');
  if (internal === void 0 || internal === false) return { secret, internal: false };
  if (internal !== true) fail(path.replace(/\.secret$/, ".internal"), "must be true");
  if (secret) fail(path.replace(/\.secret$/, ".internal"), "a secret variable is already kept from the player; drop internal");
  return { secret, internal: true };
}
var changeSecrecy = (row) => row.secret === "unlisted" ? { secret: true } : row.secret ? { masked: true } : row.internal ? { internal: true } : {};
function plain(path, value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(path, "must be an object");
  return value;
}
function template(path, value) {
  if (value === void 0) return null;
  return text(path, value).split(/(\{[^{}]*\})/).filter(Boolean).map((part) => part.startsWith("{") ? formula(path, part.slice(1, -1)) : part);
}
function render(parts, scope) {
  return parts ? parts.map((part) => typeof part === "string" ? part : String(evaluate(part, scope))).join("") : void 0;
}
var templateTrees = (parts) => (parts || []).filter((part) => typeof part !== "string");
function variablePath(path, value) {
  if (typeof value !== "string" || !/^(\/[^/~]+)+$/.test(value)) fail(path, 'must be a variable path under stat_data, e.g. "/agent/hp" (no ~ in names)');
  if (value.slice(1).split("/").some((segment) => segment.startsWith("$") || FORBIDDEN_SEGMENTS.has(segment))) fail(path, "may not name MVU metadata ($\u2026, schema) or prototype names");
  return value;
}
var primitive = (value) => typeof value === "string" || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value);
var METER = /^(-?\d+)\/(-?\d+)$/;
var parseMeter = (value) => {
  const match = typeof value === "string" ? METER.exec(value) : null;
  return match ? { cur: Number(match[1]), cap: Number(match[2]) } : null;
};
var meterText = (cur, cap) => cur + "/" + cap;
function valueSpec(at2, row, label, entries = null, field = false) {
  if (row.values !== void 0 && (!Array.isArray(row.values) || !row.values.length || !row.values.every(primitive))) fail(at2 + ".values", "must list the values it may take");
  for (const name2 of ["integer", "meter", "strict"]) if (row[name2] !== void 0 && typeof row[name2] !== "boolean") fail(at2 + "." + name2, "must be true or false");
  const meter = row.meter === true;
  if (meter && field) fail(at2 + ".meter", "a meter is a variable of its own, not a field");
  if (meter && row.values !== void 0) fail(at2 + ".values", 'a meter takes whole numbers "current/cap", not listed values');
  if (row.cap !== void 0 && !meter) fail(at2 + ".cap", "belongs to a meter (meter: true)");
  if (row.cap !== void 0 && row.max !== void 0) fail(at2 + ".max", "with cap the rules work the cap out; max limits a cap that is kept (no cap)");
  const cap = optionalFormula(at2 + ".cap", row.cap);
  const blank = meter ? meterText(0, typeof row.cap === "number" ? row.cap : 0) : 0;
  const initial = row.initial ?? (row.values ? row.values[0] : blank);
  const fits = (value) => meter ? Boolean(parseMeter(value)) : primitive(value) && !(row.integer === true && typeof value === "number" && !Number.isInteger(value));
  if (!(fits(initial) || entries && initial && typeof initial === "object" && Object.entries(initial).every(([key, value]) => entries.includes(key) && fits(value)))) {
    fail(at2 + ".initial", (meter ? 'must be "current/cap" in whole numbers, e.g. "0/3"' : row.integer === true ? "must be a whole number" : "must be a value") + (entries ? ", or one per entry" : ""));
  }
  return {
    label,
    values: row.values ? [...row.values] : null,
    initial,
    blank,
    min: optionalFormula(at2 + ".min", row.min),
    max: optionalFormula(at2 + ".max", row.max),
    integer: meter || row.integer === true,
    meter,
    cap,
    strict: row.strict === true,
    source: { min: row.min, max: row.max, cap: row.cap },
    // typed: what it holds is told (an initial value, bounds, whole numbers); left untold it may hold any value.
    typed: meter || row.integer === true || row.initial !== void 0 || row.min !== void 0 || row.max !== void 0
  };
}
function compileRulesV2(source) {
  plain("rules", source);
  if (source.format !== RULES_FORMAT || source.version !== 2) fail("rules", 'format must be "' + RULES_FORMAT + '" with version 2');
  if (JSON.stringify(source).length > MAX_RULES_BYTES) fail("rules", "is larger than " + MAX_RULES_BYTES / 1024 + " KB");
  const names = /* @__PURE__ */ new Map();
  const claim = (path, id) => {
    if (!NAME.test(id) || FORMULA_FUNCTIONS.includes(id) || id === "key" || id === "outcome") fail(path, "is not a usable name");
    if (names.has(id)) fail(path, id + " is already declared at " + names.get(id));
    names.set(id, path);
  };
  const sets = {};
  for (const [id, values] of Object.entries(source.sets || {})) {
    claim("sets." + id, id);
    if (!Array.isArray(values) || !values.length || values.some((value) => typeof value !== "string" || !value) || new Set(values).size !== values.length) fail("sets." + id, "must list distinct names");
    sets[id] = Object.freeze([...values]);
  }
  const tables = {};
  for (const [id, rows] of Object.entries(source.tables || {})) {
    claim("tables." + id, id);
    plain("tables." + id, rows);
    if (!Object.keys(rows).length) fail("tables." + id, "list at least one row");
    for (const [row, columns] of Object.entries(rows)) {
      for (const [column, value] of Object.entries(plain("tables." + id + "." + row, columns))) if (!primitive(value)) fail("tables." + id + "." + row + "." + column, "must be a number, text or true/false");
    }
    tables[id] = rows;
  }
  const paths = [];
  const ownPath = (path, value) => {
    variablePath(path, value);
    const clash = paths.find(([other]) => other === value || other.startsWith(value + "/") || value.startsWith(other + "/"));
    if (clash) fail(path, value + " overlaps " + clash[0] + " (" + clash[1] + ")");
    paths.push([value, path]);
    return value;
  };
  let party = null;
  if (source.party !== void 0) {
    const row = plain("party", source.party);
    if (typeof row.player !== "string" || !row.player.trim() || /[/~]/.test(row.player) || row.player.startsWith("$") || FORBIDDEN_SEGMENTS.has(row.player)) fail("party.player", "must name the player's own member (no / or ~)");
    if (row.initial !== void 0 && (!row.initial || typeof row.initial !== "object" || Array.isArray(row.initial))) fail("party.initial", "must be the object a new member starts as (the fields the rules do not own)");
    party = Object.freeze({ path: ownPath("party.path", row.path), label: row.label === void 0 ? "\u6210\u5458" : text("party.label", row.label), player: row.player, initial: structuredClone(row.initial ?? {}) });
    claim("party", "who");
    claim("party", "members");
    claim("party", "player");
    claim("party", "party");
  }
  const memberPaths = [];
  const memberPath = (path, value) => {
    variablePath(path, value);
    const clash = memberPaths.find(([other]) => other === value || other.startsWith(value + "/") || value.startsWith(other + "/"));
    if (clash) fail(path, value + " overlaps " + clash[0] + " (" + clash[1] + ")");
    memberPaths.push([value, path]);
    return value;
  };
  const pathOf = (at2, row, spread = null) => {
    const own = (claimer) => spread ? (spread.forEach((key) => claimer(at2 + ".path", row.path.replace(SPREAD, key))), row.path) : claimer(at2 + ".path", row.path);
    if (typeof row.path === "string" && row.path.includes(SPREAD) && !spread) fail(at2 + ".path", SPREAD + " spreads the entries of a variable over a fixed set (keys naming a set, no fields)");
    if (row.per === void 0) return { path: own(ownPath), per: null };
    if (row.per !== "member") fail(at2 + ".per", 'is "member" or left out');
    if (!party) fail(at2 + ".per", "a variable per member needs party");
    const rel = own(memberPath);
    return { path: party.path + "/" + party.player + rel, rel, per: "member" };
  };
  const bound = /* @__PURE__ */ new Set(["key"]);
  const state = {};
  for (const [id, row] of Object.entries(plain("state", source.state || {}))) {
    const at2 = "state." + id;
    claim(at2, id);
    plain(at2, row);
    const keys = row.keys === void 0 ? null : row.keys === "*" ? "*" : sets[row.keys] ? row.keys : fail(at2 + ".keys", 'names no set (or "*" for entries that are not fixed)');
    const label = row.label === void 0 ? id : text(at2 + ".label", row.label);
    let fields = null;
    if (row.fields !== void 0) {
      if (!keys) fail(at2 + ".fields", "fields belong to a variable with entries (keys)");
      if (row.initial !== void 0 || row.values !== void 0 || row.min !== void 0 || row.max !== void 0) fail(at2, "with fields, initial, values, min and max are written per field");
      fields = {};
      for (const [field, spec2] of Object.entries(plain(at2 + ".fields", row.fields))) {
        if (!NAME.test(field)) fail(at2 + ".fields." + field, "is not a usable name");
        fields[field] = valueSpec(at2 + ".fields." + field, plain(at2 + ".fields." + field, spec2), spec2.label === void 0 ? field : text(at2 + ".fields." + field + ".label", spec2.label), null, true);
      }
      if (!Object.keys(fields).length) fail(at2 + ".fields", "list at least one field");
    }
    let base = null;
    if (row.base !== void 0) {
      if (keys !== "*" || !fields) fail(at2 + ".base", 'a base table belongs to a variable with entries (keys "*") and fields');
      if (!tables[row.base]) fail(at2 + ".base", "names no table");
      for (const [entry, columns] of Object.entries(tables[row.base])) for (const column of Object.keys(columns)) if (!Object.hasOwn(fields, column)) fail(at2 + ".base", "row " + entry + " has " + column + ", which is not one of the fields");
      base = row.base;
    }
    const spec = fields ? { values: null, initial: null, blank: null, min: null, max: null, integer: false, meter: false, cap: null, strict: false, source: {}, typed: false } : valueSpec(at2, row, label, keys && keys !== "*" ? sets[keys] : null);
    if (spec.meter) claim(at2, id + "Cap");
    const changeLabel = text(at2 + ".changeLabel", row.changeLabel, true);
    if (changeLabel?.includes("{key}") && !keys) fail(at2 + ".changeLabel", "{key} needs a variable with entries (keys)");
    const spread = typeof row.path === "string" && row.path.includes(SPREAD) ? keys && keys !== "*" && !fields && row.path.split(SPREAD).length === 2 ? sets[keys] : fail(at2 + ".path", SPREAD + " spreads the entries of a variable over a fixed set (keys naming a set, no fields), once in the path") : null;
    state[id] = { id, ...pathOf(at2, row, spread), spread: !!spread, label, changeLabel, keys, entries: keys && keys !== "*" ? sets[keys] : null, fields, base, ...spec, ...secrecy(at2 + ".secret", row.secret, row.internal) };
  }
  const read = {};
  for (const [id, spec] of Object.entries(source.read || {})) {
    claim("read." + id, id);
    read[id] = { id, ...pathOf("read." + id, spec && typeof spec === "object" ? spec : { path: spec }) };
  }
  const derived = {};
  for (const [id, row] of Object.entries(source.derived || {})) {
    const at2 = "derived." + id;
    claim(at2, id);
    plain(at2, row);
    derived[id] = { id, ...pathOf(at2, row), label: row.label === void 0 ? id : text(at2 + ".label", row.label), value: formula(at2 + ".value", row.value), ...secrecy(at2 + ".secret", row.secret, row.internal) };
  }
  const meters = Object.fromEntries(Object.values(state).filter((row) => row.meter).flatMap((row) => [[row.id, { id: row.id, part: "cur" }], [row.id + "Cap", { id: row.id, part: "cap" }]]));
  const global = /* @__PURE__ */ new Set([...Object.keys(state), ...Object.keys(meters), ...Object.keys(read), ...Object.keys(derived), ...Object.keys(sets), ...Object.keys(tables), ...party ? ["who", "members", "player", "party"] : []]);
  const check = (at2, tree, known) => {
    for (const name2 of formulaNames(tree)) if (!known.has(name2) && !FORMULA_FUNCTIONS.includes(name2)) fail(at2, "reads unknown name " + name2);
  };
  for (const row of Object.values(state)) for (const spec of [row, ...Object.values(row.fields || {})]) for (const tree of [spec.min, spec.max, spec.cap].filter(Boolean)) check("state." + row.id, tree, /* @__PURE__ */ new Set([...global, ...bound]));
  for (const row of Object.values(derived)) check("derived." + row.id, row.value, global);
  const order = derivedOrder(derived);
  const readers = {};
  const reads = (id, tree) => {
    for (const name2 of formulaNames(tree)) if (name2 !== "key" && global.has(name2)) (readers[name2] ??= /* @__PURE__ */ new Set()).add(id);
  };
  for (const row of Object.values(state)) for (const spec of [row, ...Object.values(row.fields || {})]) for (const tree of [spec.min, spec.max, spec.cap].filter(Boolean)) reads(row.id, tree);
  for (const row of Object.values(derived)) reads(row.id, row.value);
  const actions = {};
  for (const [id, row] of Object.entries(plain("actions", source.actions || {}))) {
    if (!NAME.test(id)) fail("actions." + id, "is not a usable name");
    actions[id] = compileAction("actions." + id, id, plain("actions." + id, row), { sets, tables, state, read, global, check, party });
  }
  if (!Object.keys(actions).length) fail("actions", "declare at least one action");
  return Object.freeze({
    format: RULES_FORMAT,
    name: text("rules.name", source.name),
    guide: text("rules.guide", source.guide, true),
    sets,
    tables,
    state,
    read,
    derived,
    order,
    actions,
    party,
    meters,
    readers: Object.fromEntries(Object.entries(readers).map(([name2, ids]) => [name2, [...ids]]))
  });
}
var PLAYER_BY_USER = "{{user}}";
var boundRules = /* @__PURE__ */ new WeakMap();
function bindPlayer(rules, userName) {
  if (rules?.party?.player !== PLAYER_BY_USER) return rules;
  const name2 = String(userName ?? "").trim();
  if (!name2 || name2.length > 40 || /[/~\u0000-\u001f]/.test(name2) || name2.startsWith("$") || FORBIDDEN_SEGMENTS.has(name2)) throw new Error("The player's name " + JSON.stringify(name2) + " cannot key the player's " + rules.party.label + ": give the player a name of at most 40 characters, without / or ~");
  let byName = boundRules.get(rules);
  if (!byName) boundRules.set(rules, byName = /* @__PURE__ */ new Map());
  if (!byName.has(name2)) {
    const at2 = (row) => row.per === "member" ? { ...row, path: rules.party.path + "/" + name2 + row.rel } : row;
    const each = (rows) => Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, at2(row)]));
    byName.set(name2, Object.freeze({ ...rules, party: Object.freeze({ ...rules.party, player: name2 }), state: each(rules.state), read: each(rules.read) }));
  }
  return byName.get(name2);
}
var memberRules = /* @__PURE__ */ new WeakMap();
function rulesFor(rules, who) {
  if (!rules.party || who === rules.party.player) return rules;
  let byWho = memberRules.get(rules);
  if (!byWho) memberRules.set(rules, byWho = /* @__PURE__ */ new Map());
  if (!byWho.has(who)) {
    const at2 = (row) => row.per === "member" ? { ...row, path: rules.party.path + "/" + who + row.rel } : row;
    const state = Object.fromEntries(Object.entries(rules.state).map(([id, row]) => [id, row.per === "member" ? { ...at2(row), member: who, label: who + "\xB7" + row.label, ...row.changeLabel ? { changeLabel: who + "\xB7" + row.changeLabel } : {} } : row]));
    byWho.set(who, Object.freeze({ ...rules, state, read: Object.fromEntries(Object.entries(rules.read).map(([id, row]) => [id, at2(row)])) }));
  }
  return byWho.get(who);
}
var ROLL_TERM = "#";
var DICE_TERM = /(?<![\w\u4e00-\u9fff.)\]'])(\d+|\([^()]*\))?d(\d+|\([^()]*\))(?![\w\u4e00-\u9fff(])/g;
var unwrap = (source) => source.startsWith("(") ? source.slice(1, -1) : source;
function renameIds(tree, rename) {
  if (!tree || typeof tree !== "object") return tree;
  if (Array.isArray(tree)) return tree.map((item) => renameIds(item, rename));
  const next = Object.fromEntries(Object.entries(tree).map(([key, value]) => [key, renameIds(value, rename)]));
  if (next.n === "id") next.v = rename(next.v);
  return next;
}
function rollText(spec, scope, termScope) {
  const parts = [];
  const walk = (tree, sign) => {
    if (tree.n === "bin" && (tree.op === "+" || tree.op === "-")) return walk(tree.a, sign) && walk(tree.b, tree.op === "-" ? -sign : sign);
    if (tree.n === "id" && tree.v.startsWith(ROLL_TERM)) {
      const term = spec.terms[Number(tree.v.slice(1))], count = evaluate(term.count, scope);
      parts.push([sign, count + "d" + evaluate(term.sides, scope)]);
      return true;
    }
    if ([...formulaNames(tree)].some((name2) => name2.startsWith(ROLL_TERM))) return false;
    const value = evaluate(tree, termScope);
    if (typeof value !== "number") return false;
    if (value !== 0) parts.push([value < 0 ? -sign : sign, String(Math.abs(value))]);
    return true;
  };
  if (!walk(spec.roll, 1)) return spec.source;
  return parts.map(([sign, text2], index) => (index ? sign < 0 ? " - " : " + " : sign < 0 ? "-" : "") + text2).join("");
}
function compileRoll(at2, source) {
  if (typeof source !== "string" || !source.trim()) fail(at2, 'must be a dice expression, e.g. "1d6 + 4d100 + 3"');
  const terms = [];
  const replaced = source.replace(DICE_TERM, (_, count, sides) => {
    terms.push({ count: formula(at2, unwrap(count ?? "1")), sides: formula(at2, unwrap(sides)) });
    return " __roll" + (terms.length - 1) + "__ ";
  });
  if (!terms.length) fail(at2, "has no dice: write them as NdS, e.g. 2d6, d8 or (n)d(sides)");
  return { roll: renameIds(formula(at2, replaced), (name2) => /^__roll\d+__$/.test(name2) ? ROLL_TERM + name2.slice(6, -2) : name2), terms, source };
}
function derivedOrder(derived) {
  const order = [], state = /* @__PURE__ */ new Map();
  const visit = (id, trail) => {
    if (state.get(id) === "done") return;
    if (state.get(id) === "open") fail("derived." + id, "depends on itself through " + [...trail, id].join(" \u2192 "));
    state.set(id, "open");
    for (const name2 of formulaNames(derived[id].value)) if (derived[name2]) visit(name2, [...trail, id]);
    state.set(id, "done");
    order.push(id);
  };
  for (const id of Object.keys(derived)) visit(id, []);
  return order;
}
function compileAction(path, id, row, { sets, tables, state, read, global, check, party }) {
  const own = /* @__PURE__ */ new Set();
  const claim = (at2, name2) => {
    if (!NAME.test(name2 || "")) fail(at2, "needs an id that is a usable name");
    if (global.has(name2) || own.has(name2) || FORMULA_FUNCTIONS.includes(name2) || name2 === "key" || name2 === "outcome") fail(at2, name2 + " is already a name of these rules; pick another name");
    own.add(name2);
  };
  const params = Object.entries(row.params || {}).map(([name2, spec]) => {
    claim(path + ".params." + name2, name2);
    return compileItem(path + ".params." + name2, name2, plain(path + ".params." + name2, spec), { sets, tables, state });
  });
  const dice = {};
  for (const [name2, spec] of Object.entries(row.dice || {})) {
    const at2 = path + ".dice." + name2;
    claim(at2, name2);
    plain(at2, spec);
    if (spec.mark !== void 0 && (!Array.isArray(spec.mark) || !spec.mark.length || !spec.mark.every((face) => Number.isInteger(face) && face >= 1 && face <= 1e3))) fail(at2 + ".mark", "must be a list of faces, e.g. [3]");
    if (spec.markColor !== void 0 && (spec.mark === void 0 || typeof spec.markColor !== "string" || !/^#[0-9a-fA-F]{6}$/.test(spec.markColor))) fail(at2 + ".markColor", "must be a #rrggbb colour next to mark");
    if (spec.look !== void 0 && (typeof spec.look !== "string" || !LOOK.test(spec.look))) fail(at2 + ".look", 'must be a short name, e.g. "sponsor"');
    if (spec.order !== void 0 && !(Number.isInteger(spec.order) && spec.order >= 1 && spec.order <= 9)) fail(at2 + ".order", "must be a whole number from 1 to 9");
    const look = { ...spec.mark ? { mark: [...spec.mark] } : {}, ...spec.markColor ? { markColor: spec.markColor } : {}, ...spec.look ? { look: spec.look } : {}, ...spec.order ? { order: spec.order } : {} };
    if (spec.roll !== void 0) {
      if (spec.count !== void 0 || spec.sides !== void 0) fail(at2, "give either roll or count and sides");
      if (spec.read !== void 0 || spec.adjusted !== void 0 || spec.cancel !== void 0) fail(at2 + ".read", "a dice expression reads as its value; read belongs to a group of count and sides");
      dice[name2] = { ...compileRoll(at2 + ".roll", spec.roll), ...look };
    } else dice[name2] = { count: formula(at2 + ".count", spec.count), sides: formula(at2 + ".sides", spec.sides), ...look, ...compileRead(at2, spec) };
  }
  const compileStep = (key, step) => {
    if (step && typeof step === "object" && !Array.isArray(step)) {
      const at2 = path + "." + key + "." + step.name, folds = FOLDS.filter((fold) => step[fold] !== void 0);
      claim(at2, step.name);
      if (folds.length !== 1) fail(at2, "a step over entries has one of sum, max or min");
      return { name: step.name, each: formula(at2 + ".each", step.each), fold: folds[0], of: formula(at2 + "." + folds[0], step[folds[0]]), when: optionalFormula(at2 + ".when", step.when) };
    }
    if (!Array.isArray(step) || step.length !== 2) fail(path + "." + key, 'each step is ["name", "formula"] or {name, each, sum|max|min, when}');
    claim(path + "." + key + "." + step[0], step[0]);
    return { name: step[0], value: formula(path + "." + key + "." + step[0], step[1]) };
  };
  const steps = (key, list) => (list || []).map((step) => compileStep(key, step));
  const before = steps("let", row.let);
  const rules = (key, list) => (list || []).map((rule, index) => {
    const at2 = path + "." + key + "." + index;
    if (plain(at2, rule).for !== void 0 && (key !== "require" || !party)) fail(at2 + ".for", key === "require" ? "a requirement for each member needs party" : "only a requirement (require) is checked for each member");
    return { when: formula(at2 + ".when", rule.when), message: template(at2 + ".message", rule.message), for: optionalFormula(at2 + ".for", rule.for) };
  });
  const require2 = rules("require", row.require);
  const sequence = (row.choices || []).map((spec, index) => {
    if (Array.isArray(spec) || spec && typeof spec === "object" && spec.id === void 0 && spec.name !== void 0) {
      const step = compileStep("choices", spec);
      return { ...step, reads: [...[step.value, step.each, step.of, step.when].filter(Boolean).reduce((names, tree) => formulaNames(tree, names), /* @__PURE__ */ new Set())] };
    }
    plain(path + ".choices." + index, spec);
    claim(path + ".choices." + index, spec.id);
    const choice = compileItem(path + ".choices." + spec.id, spec.id, spec, { sets, tables, state });
    if (choice.kind === "text" || choice.kind === "among") fail(choice.path, "a choice is not " + (choice.kind === "text" ? "free text" : "among names a formula gives") + "; give it options");
    if (spec.by !== void 0 && !["player", "gm"].includes(spec.by)) fail(choice.path + ".by", "must be player or gm");
    const trees = [choice.when, choice.min, choice.max, choice.default, ...templateTrees(choice.hint)].filter((tree) => tree && typeof tree === "object");
    const reads2 = trees.reduce((names, tree) => formulaNames(tree, names), /* @__PURE__ */ new Set()), rest = trees.filter((tree) => tree !== choice.when).reduce((names, tree) => formulaNames(tree, names), /* @__PURE__ */ new Set());
    return { ...choice, by: spec.by || "player", reads: [...reads2], whenOnly: [...reads2].filter((name2) => !rest.has(name2)) };
  });
  const choices = sequence.filter((item) => item.kind);
  const after = steps("then", row.then);
  const ensure = rules("ensure", row.ensure);
  const outcomes = (row.outcomes || []).map((outcome, index) => {
    const at2 = path + ".outcomes." + index;
    plain(at2, outcome);
    if (outcome.show !== void 0 && !CHECK_SHOWS.includes(outcome.show)) fail(at2 + ".show", "must be one of " + CHECK_SHOWS.join(", "));
    if (outcome.tone !== void 0 && !TONES.includes(outcome.tone)) fail(at2 + ".tone", "must be one of " + TONES.join(", "));
    const when = optionalFormula(at2 + ".when", outcome.when);
    return {
      id: text(at2 + ".id", outcome.id),
      label: text(at2 + ".label", outcome.label),
      when,
      reads: when ? [...formulaNames(when)] : [],
      text: template(at2 + ".text", outcome.text),
      stop: template(at2 + ".stop", outcome.stop),
      ...outcome.show ? { show: outcome.show } : {},
      ...outcome.tone ? { tone: outcome.tone } : {}
    };
  });
  if (outcomes.length && outcomes.at(-1).when !== null) fail(path + ".outcomes", "the last outcome is the default and has no when");
  const effects = (row.effects || []).map((effect, index) => {
    const at2 = path + ".effects." + index;
    plain(at2, effect);
    const target = state[effect.var] || fail(at2 + ".var", "names no state variable" + (Object.keys(state).length ? "; state: " + Object.keys(state).join(", ") : ""));
    if (target.keys && effect.key === void 0 && effect.each === void 0) fail(at2, effect.var + " has entries: give key or each");
    if (!target.keys && (effect.key !== void 0 || effect.each !== void 0)) fail(at2, effect.var + " has no entries: no key or each");
    const how = ["add", "set", "remove"].filter((name2) => effect[name2] !== void 0 && effect[name2] !== false);
    if (how.length !== 1) fail(at2, "give exactly one of add, set or remove");
    const changeLabel = text(at2 + ".changeLabel", effect.changeLabel, true);
    if (changeLabel?.includes("{key}") && !target.keys) fail(at2 + ".changeLabel", "{key} needs a variable with entries (keys)");
    if (effect.remove !== void 0 && !(effect.remove === true && target.keys === "*")) fail(at2 + ".remove", 'removes an entry of a variable whose entries are not fixed (keys "*")');
    if (target.fields && !effect.remove && !Object.hasOwn(target.fields, effect.field ?? "")) fail(at2 + ".field", effect.var + " has fields: name one of " + Object.keys(target.fields).join(", "));
    if ((!target.fields || effect.remove) && effect.field !== void 0) fail(at2 + ".field", target.fields ? "remove takes the whole entry, no field" : effect.var + " has no fields");
    if (effect.for !== void 0 && target.per !== "member") fail(at2 + ".for", effect.var + " is not kept per member");
    if (effect.part !== void 0) {
      if (effect.part !== "cap") fail(at2 + ".part", 'is "cap" or left out');
      if (!target.meter) fail(at2 + ".part", effect.var + " is not a meter (meter: true)");
      if (target.cap) fail(at2 + ".part", effect.var + "'s cap is worked out by the rules (cap), not changed by an effect");
      if (effect.remove !== void 0) fail(at2 + ".part", "remove takes the whole entry");
    }
    return {
      var: target.id,
      field: effect.field ?? null,
      part: effect.part === "cap" ? "cap" : "cur",
      for: optionalFormula(at2 + ".for", effect.for),
      key: optionalFormula(at2 + ".key", effect.key),
      each: optionalFormula(at2 + ".each", effect.each),
      add: optionalFormula(at2 + ".add", effect.add),
      set: optionalFormula(at2 + ".set", effect.set),
      remove: effect.remove === true,
      when: optionalFormula(at2 + ".when", effect.when),
      strict: effect.strict === true,
      changeLabel
    };
  });
  const report = (row.report || []).map((entry, index) => {
    const at2 = path + ".report." + index;
    plain(at2, entry);
    const value = formula(at2 + ".value", entry.value), when = optionalFormula(at2 + ".when", entry.when);
    if (entry.for !== void 0 && !party) fail(at2 + ".for", "a line for each member needs party");
    if (entry.for !== void 0 && (entry.main !== void 0 || entry.target !== void 0 || entry.steps !== void 0)) fail(at2 + ".for", "a line for each member is a plain line: no main, target or steps");
    if (entry.main !== void 0 && entry.main !== true) fail(at2 + ".main", "is true or left out");
    let target = null;
    if (entry.target !== void 0) {
      if (entry.main !== true) fail(at2 + ".target", "belongs to the main line (main: true)");
      plain(at2 + ".target", entry.target);
      if (!NEEDS.includes(entry.target.need)) fail(at2 + ".target.need", "must be one of " + NEEDS.join(" "));
      target = { label: text(at2 + ".target.label", entry.target.label), value: formula(at2 + ".target.value", entry.target.value), need: entry.target.need };
    }
    if (entry.steps !== void 0 && (!Array.isArray(entry.steps) || entry.steps.length < 2 || entry.steps.length > 8)) fail(at2 + ".steps", 'lists 2 to 8 steps, e.g. [{"label": "\u63B7\u51FA", "value": "raw"}, {"label": "\u5026\u6020", "value": "-burn"}]');
    const steps2 = (entry.steps || []).map((step, index2) => {
      plain(at2 + ".steps." + index2, step);
      if (index2 === 0 && step.when !== void 0) fail(at2 + ".steps.0.when", "the first step is where the number starts: it always holds");
      return { label: text(at2 + ".steps." + index2 + ".label", step.label), value: formula(at2 + ".steps." + index2 + ".value", step.value), when: optionalFormula(at2 + ".steps." + index2 + ".when", step.when) };
    });
    return {
      id: text(at2 + ".id", entry.id),
      label: text(at2 + ".label", entry.label),
      value,
      when,
      for: optionalFormula(at2 + ".for", entry.for),
      secret: entry.secret === true,
      ...entry.main ? { main: true } : {},
      target,
      steps: steps2,
      reads: [...[value, when, entry.for === void 0 ? null : formula(at2 + ".for", entry.for), target?.value, ...steps2.flatMap((step) => [step.value, step.when])].filter(Boolean).reduce((names, tree) => formulaNames(tree, names), /* @__PURE__ */ new Set())]
    };
  });
  if (report.filter((entry) => entry.main).length > 1) fail(path + ".report", "only one line is the main one");
  if (row.tags !== void 0 && (!Array.isArray(row.tags) || row.tags.length > 6)) fail(path + ".tags", 'must list at most 6 texts, e.g. ["\u96BE\u5EA6 {dc}"]');
  const tags = (row.tags || []).map((tag, index) => template(path + ".tags." + index, tag));
  const hidden = row.hidden === void 0 || row.hidden === false ? null : formula(path + ".hidden", row.hidden);
  if (row.by !== void 0 && !["player", "gm"].includes(row.by)) fail(path + ".by", "must be player or gm");
  if (row.page !== void 0 && (typeof row.page !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(row.page))) fail(path + ".page", `must be the id of one of the card's pages, e.g. "status"`);
  if (row.page !== void 0 && Object.keys(dice).length) fail(path + ".page", "a ruling with dice is thrown on the stage; only a ruling without dice is performed by a page");
  if (row.internal !== void 0 && row.internal !== false && row.internal !== true) fail(path + ".internal", "must be true");
  if (row.internal === true && Object.keys(dice).length) fail(path + ".internal", "a ruling with dice is thrown on the stage; only a ruling without dice is internal");
  if (row.internal === true && row.page !== void 0) fail(path + ".internal", "a ruling a page performs is shown; drop internal or page");
  if (row.perform !== void 0 && (typeof row.perform !== "string" || !row.perform.trim() || [...row.perform].length > 24)) fail(path + ".perform", 'must name a performance in 1-24 characters, e.g. "\u4EFB\u52A1\u62A5\u544A"');
  if (row.perform !== void 0 && (row.page !== void 0 || row.internal === true)) fail(path + ".perform", "a ruling is performed by the skin (perform) or by a card page (page), and an internal one not at all: keep one");
  if (row.enlist !== void 0 && row.enlist !== false && row.enlist !== true) fail(path + ".enlist", "must be true");
  if (row.enlist === true && !party) fail(path + ".enlist", "enlisting a member needs party");
  const action = {
    ...row.enlist === true ? { enlist: true } : {},
    ...row.page !== void 0 ? { page: row.page } : {},
    ...row.perform !== void 0 ? { perform: row.perform } : {},
    ...row.internal === true ? { internal: true } : {},
    id,
    path,
    label: text(path + ".label", row.label),
    title: template(path + ".title", row.title),
    summary: text(path + ".summary", row.summary, true),
    by: row.by || "gm",
    when: optionalFormula(path + ".when", row.when),
    params,
    paramOrder: paramOrder(params, own),
    dice,
    before,
    require: require2,
    sequence,
    choices,
    after,
    ensure,
    outcomes,
    effects,
    report,
    tags,
    hidden,
    text: template(path + ".text", row.text),
    stop: template(path + ".stop", row.stop)
  };
  const known = /* @__PURE__ */ new Set([...global, ...own, "key", "outcome"]);
  if (action.when) check(path + ".when", action.when, global);
  const reads = /* @__PURE__ */ new Set();
  const forTrees = new Set([
    ...effects.filter((effect) => effect.for).flatMap((effect) => [effect.key, effect.each, effect.add, effect.set, effect.when]),
    ...require2.filter((rule) => rule.for).flatMap((rule) => [rule.when, ...templateTrees(rule.message)]),
    ...report.filter((entry) => entry.for).flatMap((entry) => [entry.value, entry.when])
  ].filter(Boolean));
  const stepTrees = new Map([...before, ...sequence.filter((item) => !item.kind), ...after].map((step) => [step.name, [step.value, step.each, step.of, step.when].filter(Boolean)]));
  const memberSteps = (() => {
    const named = (trees) => trees.reduce((names, tree) => formulaNames(tree, names), /* @__PURE__ */ new Set());
    const shared = /* @__PURE__ */ new Set(), queue = [];
    const visit = (names) => {
      for (const name2 of names) if (stepTrees.has(name2) && !shared.has(name2)) {
        shared.add(name2);
        queue.push(name2);
      }
    };
    const allTrees = [
      ...require2.flatMap((rule) => [rule.when, rule.for, ...templateTrees(rule.message)]),
      ...ensure.flatMap((rule) => [rule.when, ...templateTrees(rule.message)]),
      ...outcomes.flatMap((outcome) => [outcome.when, ...templateTrees(outcome.text), ...templateTrees(outcome.stop)]),
      ...effects.flatMap((effect) => [effect.key, effect.each, effect.add, effect.set, effect.when, effect.for]),
      ...report.flatMap((entry) => [entry.value, entry.when, entry.for, entry.target?.value, ...entry.steps.flatMap((step) => [step.value, step.when])]),
      ...templateTrees(action.text),
      ...templateTrees(action.stop),
      ...templateTrees(action.title),
      ...tags.flatMap(templateTrees),
      hidden,
      ...Object.values(dice).flatMap((spec) => [spec.read?.than, spec.adjusted, ...(spec.cancel || []).map((row2) => row2.count)]),
      ...[...params, ...choices].flatMap((item) => [item.when, item.min, item.max, item.default, item.among, ...templateTrees(item.hint)]),
      ...sequence.filter((item) => item.kind).flatMap((item) => [item.when])
    ].filter((tree) => tree && typeof tree === "object");
    visit(named(allTrees.filter((tree) => !forTrees.has(tree))));
    while (queue.length) visit(named(stepTrees.get(queue.shift())));
    return new Set([...stepTrees.keys()].filter((name2) => !shared.has(name2)));
  })();
  for (const name2 of memberSteps) for (const tree of stepTrees.get(name2)) forTrees.add(tree);
  for (const [at2, tree] of [
    ...[...before, ...sequence.filter((item) => !item.kind), ...after].flatMap((step) => [step.value, step.each, step.of, step.when].filter(Boolean).map((tree2) => [path + "." + step.name, tree2])),
    ...[...require2, ...ensure].flatMap((rule) => [[path + ".require", rule.when], ...templateTrees(rule.message).map((tree2) => [path + ".message", tree2])]),
    ...outcomes.flatMap((outcome) => [outcome.when, ...templateTrees(outcome.text), ...templateTrees(outcome.stop)].filter(Boolean).map((tree2) => [path + ".outcomes." + outcome.id, tree2])),
    ...effects.flatMap((effect) => [effect.key, effect.each, effect.add, effect.set, effect.when, effect.for].filter(Boolean).map((tree2) => [path + ".effects", tree2])),
    ...report.flatMap((entry) => [entry.value, entry.when, entry.target?.value, ...entry.steps.flatMap((step) => [step.value, step.when])].filter(Boolean).map((tree2) => [path + ".report." + entry.id, tree2])),
    ...[...templateTrees(action.text), ...templateTrees(action.stop), ...templateTrees(action.title), ...tags.flatMap(templateTrees), ...hidden ? [hidden] : []].map((tree2) => [path, tree2]),
    ...Object.entries(dice).flatMap(([name2, spec]) => [spec.read?.than, spec.adjusted, ...(spec.cancel || []).map((row2) => row2.count)].filter(Boolean).map((tree2) => [path + ".dice." + name2, tree2])),
    ...[...require2, ...report].filter((row2) => row2.for).map((row2) => [path + (row2.message ? ".require" : ".report." + row2.id), row2.for]),
    ...[...params, ...choices].flatMap((item) => [item.when, item.min, item.max, item.default, item.among, ...templateTrees(item.hint)].filter((tree2) => tree2 && typeof tree2 === "object").map((tree2) => [item.path, tree2])),
    ...Object.values(dice).flatMap((spec) => spec.terms ? [[path + ".dice", spec.roll], ...spec.terms.flatMap((term) => [[path + ".dice", term.count], [path + ".dice", term.sides]])] : [[path + ".dice", spec.count], [path + ".dice", spec.sides]])
  ]) {
    if (!forTrees.has(tree)) formulaNames(tree, reads);
    check(at2, tree, /* @__PURE__ */ new Set([...known, ...Object.values(dice).flatMap((spec) => (spec.terms || []).map((_, index) => ROLL_TERM + index))]));
    for (const call of readCalls(tree)) if (call.args.length !== 1 || call.args[0].n !== "id" || !dice[call.args[0].v]?.read) fail(at2, "read() takes the name of one of this action's dice groups that has read" + (Object.keys(dice).some((name2) => dice[name2].read) ? ": " + Object.keys(dice).filter((name2) => dice[name2].read).join(", ") : ""));
  }
  if (party) {
    const perMember = (name2) => state[name2]?.per === "member" || read[name2]?.per === "member";
    action.member = action.enlist === true || reads.has("who") || [...reads].some(perMember) || effects.some((effect) => !effect.for && perMember(effect.var)) || [...params, ...choices].some((item) => item.kind === "keyOf" && perMember(item.of));
  }
  return Object.freeze(action);
}
function paramOrder(params, own) {
  const byId = new Map(params.map((param) => [param.id, param])), order = [], seen = /* @__PURE__ */ new Map();
  const visit = (param, trail) => {
    if (seen.get(param.id) === "done") return;
    if (seen.get(param.id) === "open") fail(param.path, "parameters read each other in a circle: " + [...trail.slice(trail.indexOf(param.id)), param.id].join(" \u2192 ") + "; one of them must not read the next");
    seen.set(param.id, "open");
    const trees = [param.when, param.min, param.max, param.default, param.among].filter((tree) => tree && typeof tree === "object");
    for (const name2 of trees.reduce((names, tree) => formulaNames(tree, names), /* @__PURE__ */ new Set())) {
      if (byId.has(name2)) visit(byId.get(name2), [...trail, param.id]);
      else if (own.has(name2)) fail(param.path, "reads " + name2 + ", which this action works out only after its parameters (a dice group, a step or a choice); a parameter reads the game and the other parameters");
    }
    seen.set(param.id, "done");
    order.push(param);
  };
  for (const param of params) visit(param, []);
  return order;
}
function readCalls(tree, calls = []) {
  if (tree.n === "call" && tree.f === "read") calls.push(tree);
  for (const child of [tree.a, tree.b, tree.c, tree.o, tree.k, ...tree.args || []]) if (child && typeof child === "object") readCalls(child, calls);
  return calls;
}
function compileRead(at2, spec) {
  const countOnly = (name2, message) => {
    if (spec[name2] !== void 0) fail(at2 + "." + name2, message);
  };
  if (spec.read === void 0 || READS.includes(spec.read)) {
    for (const name2 of ["adjusted", "cancel"]) countOnly(name2, "belongs to a group read as a count ({count: [faces]})");
    return spec.read === void 0 ? {} : { read: { how: spec.read } };
  }
  const count = spec.read && typeof spec.read === "object" && !Array.isArray(spec.read) ? spec.read.count : void 0;
  if (Array.isArray(count) && count.length && count.every((face) => Number.isInteger(face) && face >= 1 && face <= 1e3)) {
    if (spec.cancel !== void 0 && (!Array.isArray(spec.cancel) || !spec.cancel.length || spec.cancel.length > 6)) fail(at2 + ".cancel", 'lists 1 to 6 causes, e.g. [{"label": "\u5026\u6020", "count": "burn"}]');
    const cancel = (spec.cancel || []).map((row, index) => {
      plain(at2 + ".cancel." + index, row);
      const tree = formula(at2 + ".cancel." + index + ".count", row.count);
      return { label: text(at2 + ".cancel." + index + ".label", row.label), count: tree, reads: [...formulaNames(tree)] };
    });
    return { read: { how: "count", faces: [...count] }, ...spec.adjusted !== void 0 ? { adjusted: formula(at2 + ".adjusted", spec.adjusted) } : {}, ...cancel.length ? { cancel } : {} };
  }
  const match = typeof count === "string" ? /^\s*(>=|<=|>|<|==|!=)(.+)$/.exec(count) : null;
  if (!match) fail(at2 + ".read", 'is sum, highest, lowest, {count: [faces]} or {count: ">= n"}');
  for (const name2 of ["adjusted", "cancel"]) countOnly(name2, "belongs to a group read as a count of listed faces ({count: [faces]})");
  return { read: { how: "count", op: match[1], than: formula(at2 + ".read.count", match[2].trim()) } };
}
var COMPARE = { ">=": (a, b) => a >= b, "<=": (a, b) => a <= b, ">": (a, b) => a > b, "<": (a, b) => a < b, "==": (a, b) => a === b, "!=": (a, b) => a !== b };
function readPool(read, faces, scope) {
  if (read.how === "sum") return { value: faces.reduce((total, face) => total + face, 0), flags: faces.map(() => "kept") };
  if (read.how === "highest" || read.how === "lowest") {
    if (!faces.length) return { value: 0, flags: [] };
    const best = read.how === "highest" ? Math.max(...faces) : Math.min(...faces), at2 = faces.indexOf(best);
    return { value: best, flags: faces.map((_, index) => index === at2 ? "kept" : "dropped") };
  }
  const than = read.faces ? null : evaluate(read.than, scope);
  const flags = faces.map((face) => (read.faces ? read.faces.includes(face) : COMPARE[read.op](face, than)) ? "kept" : "dropped");
  return { value: flags.filter((flag) => flag === "kept").length, flags };
}
function adjustPool(listed, sides, read, faces, to) {
  if (typeof to !== "number" || !Number.isFinite(to)) throw new Error("adjusted must give a number, got " + JSON.stringify(to));
  const flags = [...read.flags], after = [...faces];
  let left = Math.max(0, Math.min(faces.length, to)) - read.value;
  const off = Array.from({ length: sides }, (_, index) => index + 1).find((face) => !listed.includes(face));
  for (let index = 0; left > 0 && index < faces.length; index++) if (flags[index] === "dropped") {
    flags[index] = "changed";
    after[index] = listed[0];
    left--;
  }
  for (let index = faces.length - 1; left < 0 && off !== void 0 && index >= 0; index--) if (flags[index] === "kept") {
    flags[index] = "changed";
    after[index] = off;
    left++;
  }
  return flags.includes("changed") ? { flags, after } : null;
}
function cancelPool(cancel, read, scope) {
  const flags = [...read.flags], causes = [];
  let value = read.value;
  for (const row of cancel) {
    const want = evaluate(row.count, scope);
    if (!Number.isInteger(want) || want < 0) throw new Error("cancel " + row.label + " must give a whole number of dice, got " + JSON.stringify(want));
    let struck = 0;
    for (let index = 0; struck < want && index < flags.length; index++) if (flags[index] === "kept") {
      flags[index] = "cancelled";
      struck++;
    }
    if (struck) causes.push({ label: row.label, count: struck });
    value -= struck;
  }
  return causes.length ? { read: { value, flags }, causes } : null;
}
function struckFaces(action, prepared, unknown) {
  let faces = prepared.faces;
  const reads = { ...prepared.values[READ] };
  for (const [name2, spec] of Object.entries(action.dice)) {
    if (!spec.cancel || !faces[name2] || spec.cancel.some((row) => row.reads.some((id) => unknown.has(id)))) continue;
    const struck = cancelPool(spec.cancel, reads[name2], prepared.scope);
    if (!struck) continue;
    reads[name2] = struck.read;
    faces = { ...faces, [name2]: { ...faces[name2], flags: struck.read.flags, cancel: struck.causes } };
  }
  return { faces, reads };
}
function compileItem(path, id, row, { sets, tables, state }) {
  const base = { id, path, label: row.label === void 0 ? id : text(path + ".label", row.label), hint: template(path + ".hint", row.hint), when: optionalFormula(path + ".when", row.when) };
  if (row.int) {
    plain(path + ".int", row.int);
    return { ...base, kind: "int", min: formula(path + ".int.min", row.int.min), max: formula(path + ".int.max", row.int.max), default: optionalFormula(path + ".int.default", row.int.default) };
  }
  if (row.options || row.table) {
    let options;
    if (row.table) options = Object.fromEntries(Object.entries(tables[row.table] || fail(path + ".table", "names no table")).map(([value, columns]) => [value, { ...columns, label: typeof columns.label === "string" ? columns.label : value }]));
    else {
      options = {};
      for (const [value, option] of Object.entries(plain(path + ".options", row.options))) options[value] = typeof option === "string" ? { label: option } : { ...plain(path + ".options." + value, option), label: text(path + ".options." + value + ".label", option.label), ...option.hint === void 0 ? {} : { hint: text(path + ".options." + value + ".hint", option.hint) } };
      if (!Object.keys(options).length) fail(path + ".options", "list at least one option");
    }
    if (row.default !== void 0 && !Object.hasOwn(options, row.default)) fail(path + ".default", "is not an option");
    return { ...base, kind: "options", options, defaultValue: row.default ?? null };
  }
  if (row.set) return { ...base, kind: "set", set: sets[row.set] ? row.set : fail(path + ".set", "names no set"), defaultValue: row.default ?? null };
  if (row.pick) {
    plain(path + ".pick", row.pick);
    return { ...base, kind: "pick", set: sets[row.pick.set] ? row.pick.set : fail(path + ".pick.set", "names no set"), min: formula(path + ".pick.min", row.pick.min ?? 0), max: formula(path + ".pick.max", row.pick.max) };
  }
  if (row.keyOf) return { ...base, kind: "keyOf", of: state[row.keyOf]?.keys ? row.keyOf : fail(path + ".keyOf", "names no state variable with entries") };
  if (row.among !== void 0) return { ...base, kind: "among", among: formula(path + ".among", row.among) };
  if (row.text) {
    const { max = 40, free = false } = plain(path + ".text", row.text), limit = free === true ? 2e3 : 200;
    if (free !== true && free !== false) fail(path + ".text.free", "must be true or false");
    if (!Number.isInteger(max) || max < 1 || max > limit) fail(path + ".text.max", "must be a whole number from 1 to " + limit);
    return { ...base, kind: "text", max, free };
  }
  if (row.type === "boolean") return { ...base, kind: "boolean", defaultValue: row.default === true };
  return fail(path, "is one of " + ITEM_KINDS);
}
var SPREAD = "{key}";
var entryPath = (row, base, key) => row.spread ? base.replace(SPREAD, key) : base + "/" + key;
var rowValue = (node, row, base) => row.spread ? Object.fromEntries(row.entries.flatMap((key) => {
  const value = at(node, entryPath(row, base, key));
  return value === void 0 ? [] : [[key, value]];
})) : at(node, base);
function entryOf(row, path, base) {
  if (row.spread) return row.entries.find((key) => path === entryPath(row, base, key)) ?? null;
  if (path === base) return "";
  return row.keys && path.startsWith(base + "/") ? path.slice(base.length + 1) : null;
}
function at(node, path) {
  for (const part of path.slice(1).split("/")) node = node && typeof node === "object" && Object.hasOwn(node, part) ? node[part] : void 0;
  return node;
}
var entryInitial = (row, key) => row.initial && typeof row.initial === "object" ? row.initial[key] ?? row.blank : row.initial;
function misfit(spec, value, key) {
  if (spec.meter) return parseMeter(value) ? null : "type";
  if (spec.values) return spec.values.includes(value) ? null : spec.values.some((listed) => typeof listed === typeof value) ? "range" : "type";
  if (!spec.typed) return null;
  const kind = typeof entryInitial(spec, key);
  if (kind === "number" ? !(typeof value === "number" && Number.isFinite(value)) : typeof value !== kind) return "type";
  return spec.integer && !Number.isInteger(value) ? "range" : null;
}
function kindText(spec, key) {
  if (key === null && spec.initial && typeof spec.initial === "object") key = Object.keys(spec.initial)[0];
  if (spec.meter) return '"\u5F53\u524D/\u4E0A\u9650"\uFF0C\u4E24\u8FB9\u662F\u6574\u6570';
  if (spec.values) return spec.values.map((value) => JSON.stringify(value)).join("\u3001") + " \u4E4B\u4E00";
  if (!spec.typed) return "\u6570\u5B57\u3001\u6587\u5B57\u6216 true/false";
  const kind = typeof entryInitial(spec, key);
  return kind === "number" ? spec.integer ? "\u6574\u6570" : "\u6570\u5B57" : kind === "boolean" ? "true \u6216 false" : "\u6587\u5B57";
}
var readablePath = (pointer) => pointer.replace(/^\/stat_data/, "").slice(1).split("/").join(" \u203A ");
function problemText(problem) {
  const where = readablePath(problem.path);
  return where + "\uFF08" + problem.path + "\uFF09\u73B0\u5728\u662F " + JSON.stringify(problem.value) + "\uFF0C\u5E94\u4E3A" + problem.allowed + "\u3002\u5728\u53D8\u91CF\u9762\u677F\u628A " + where + " \u6539\u6210" + problem.allowed + "\uFF08\u5982 " + JSON.stringify(problem.example) + "\uFF09\uFF0C\u6216\u66F4\u65B0\u4EBA\u7269\u5361\u3002";
}
var fieldDefaults = (row) => Object.fromEntries(Object.entries(row.fields).map(([field, spec]) => [field, spec.initial]));
function readRulesState(rules, variables) {
  const problems = [], values = readState(rules, variables, problems);
  if (problems.length) throw new Error("\u89C4\u5219\u8BFB\u5230\u7684\u53D8\u91CF\u5F62\u72B6\u4E0D\u5BF9\uFF0C\u8FD9\u6B21\u6CA1\u6709\u6267\u884C\uFF1A\n" + problems.map(problemText).join("\n"));
  return values;
}
function readState(rules, variables, problems) {
  const values = {};
  for (const row of Object.values(rules.state)) if (row.per !== "member") values[row.id] = readRow(rules, row, rowValue(variables, row, row.path), problems, row.path);
  for (const row of Object.values(rules.read)) if (row.per !== "member") values[row.id] = at(variables, row.path) ?? null;
  if (rules.party) {
    const table = at(variables, rules.party.path), names = Object.keys(table && typeof table === "object" ? table : {}).filter((key) => !key.startsWith("$"));
    values[MEMBERS] = Object.fromEntries([.../* @__PURE__ */ new Set([rules.party.player, ...names])].map((name2) => [name2, readMember(rules, table?.[name2], problems, rules.party.path + "/" + name2)]));
  }
  for (const id of rules.order) {
    const row = rules.derived[id], held = (name2) => at(variables, row.per === "member" ? rules.party.path + "/" + name2 + row.rel : row.path);
    const value = (held2, view) => held2 === void 0 ? evaluate(row.value, scopeOf(rules, null, view, {})) : held2;
    if (row.per === "member") for (const name2 of Object.keys(values[MEMBERS])) values[MEMBERS][name2] = { ...values[MEMBERS][name2], [id]: value(held(name2), viewOf(rules, values, name2)) };
    else values[id] = value(held(), viewOf(rules, values));
  }
  return values;
}
function readRow(rules, row, value, problems = null, base = "") {
  const held = (spec, key, value2, path) => {
    const rule = problems && value2 !== void 0 ? misfit(spec, value2, key) : null;
    if (!rule) return value2;
    const initial = entryInitial(spec, key);
    problems.push({ path: "/stat_data" + path, rule, value: value2, allowed: kindText(spec, key), example: initial });
    return initial;
  };
  if (!row.keys) return value === void 0 ? row.initial : held(row, null, value, base);
  const keys = row.keys === "*" ? Object.keys(value && typeof value === "object" ? value : {}).filter((key) => !key.startsWith("$")) : rules.sets[row.keys];
  const table = row.base ? rules.tables[row.base] : {}, names = [.../* @__PURE__ */ new Set([...Object.keys(table), ...keys])];
  const entry = (key) => value && typeof value === "object" && value[key] !== void 0 ? value[key] : void 0;
  return Object.fromEntries(names.map((key) => [key, row.fields ? { ...fieldDefaults(row), ...table[key], ...Object.fromEntries(Object.entries(entry(key) ?? {}).filter(([field]) => Object.hasOwn(row.fields, field)).map(([field, value2]) => [field, held(row.fields[field], null, value2, entryPath(row, base, key) + "/" + field)])) } : held(row, key, entry(key), entryPath(row, base, key)) ?? entryInitial(row, key)]));
}
function readMember(rules, member, problems = null, base = "") {
  const own = {};
  for (const row of Object.values(rules.state)) if (row.per === "member") own[row.id] = readRow(rules, row, rowValue(member, row, row.rel), problems, base + row.rel);
  for (const row of Object.values(rules.read)) if (row.per === "member") own[row.id] = at(member, row.rel) ?? null;
  return own;
}
var MEMBERS = "$members";
function viewOf(rules, state, who = rules.party?.player, members) {
  if (!rules.party) return state;
  const view = { ...state, ...state[MEMBERS][who] ?? readMember(rules, void 0), who, player: rules.party.player, members: members ?? Object.keys(state[MEMBERS]), party: state[MEMBERS] };
  return view;
}
function memberSkeleton(rules) {
  const member = structuredClone(rules.party.initial);
  const put = (path, value) => {
    const parts = path.slice(1).split("/"), parent = parts.slice(0, -1).reduce((node, key) => node[key] && typeof node[key] === "object" ? node[key] : node[key] = {}, member);
    const last = parts.at(-1);
    if (value && typeof value === "object" && parent[last] && typeof parent[last] === "object") parent[last] = { ...parent[last], ...value };
    else if (parent[last] === void 0) parent[last] = value;
  };
  for (const row of Object.values(rules.state).filter((row2) => row2.per === "member")) {
    if (row.spread) {
      for (const key of row.entries) put(entryPath(row, row.rel, key), entryInitial(row, key));
      continue;
    }
    put(row.rel, row.keys ? Object.fromEntries((row.keys === "*" ? [] : rules.sets[row.keys]).map((key) => [key, entryInitial(row, key)])) : row.initial);
  }
  return member;
}
function foldRecords(rules, state, records) {
  const next = structuredClone(state);
  const rows = [...Object.values(rules.state), ...Object.values(rules.derived)].filter((row) => row.per !== "member");
  const mine = [...Object.values(rules.state), ...Object.values(rules.derived)].filter((row) => row.per === "member");
  const apply2 = (target, row, key, change) => {
    if (key === "") {
      if (Object.hasOwn(change, "to")) target[row.id] = change.to;
      return;
    }
    const cut = row.fields ? key.indexOf("/") : -1;
    if (cut >= 0) {
      const entry = key.slice(0, cut), field = key.slice(cut + 1);
      if (Object.hasOwn(row.fields, field) && Object.hasOwn(change, "to")) target[row.id] = { ...target[row.id], [entry]: { ...target[row.id]?.[entry] ?? fieldDefaults(row), [field]: change.to } };
      return;
    }
    if (Object.hasOwn(change, "to")) target[row.id] = { ...target[row.id], [key]: change.to };
    else {
      target[row.id] = { ...target[row.id] };
      delete target[row.id][key];
    }
  };
  for (const record of records) for (const change of Array.isArray(record?.changes) ? record.changes : []) {
    if (typeof change?.path !== "string") continue;
    if (rules.party && change.path.startsWith(rules.party.path + "/")) {
      const [name2, ...rest] = change.path.slice(rules.party.path.length + 1).split("/"), path = rest.length ? "/" + rest.join("/") : "";
      if (!path) {
        if (Object.hasOwn(change, "to")) next[MEMBERS][name2] = readMember(rules, change.to);
        else delete next[MEMBERS][name2];
        continue;
      }
      const row2 = mine.find((item) => entryOf(item, path, item.rel) !== null);
      if (!row2) continue;
      next[MEMBERS][name2] ??= readMember(rules, void 0);
      apply2(next[MEMBERS][name2], row2, entryOf(row2, path, row2.rel), change);
      continue;
    }
    const row = rows.find((item) => entryOf(item, change.path, item.path) !== null);
    if (row) apply2(next, row, entryOf(row, change.path, row.path), change);
  }
  return next;
}
function meterPart(row, value, part) {
  const one = (value2, key) => {
    const meter = parseMeter(value2);
    if (!meter) throw new Error(row.label + (key === null ? "" : "\xB7" + key) + ' must be "current/cap" in whole numbers, e.g. "2/3", not ' + JSON.stringify(value2));
    return meter[part];
  };
  return row.keys ? Object.fromEntries(Object.entries(value ?? {}).map(([key, entry]) => [key, one(entry, key)])) : one(value, null);
}
function scopeOf(rules, action, state, values) {
  const items = action ? [...action.params, ...action.choices] : [];
  return {
    read(node) {
      const read = values[READ]?.[node.v];
      if (!read) throw new Error("read(" + node.v + ") is not known here");
      return read.value;
    },
    get(name2) {
      if (Object.hasOwn(values, name2)) return values[name2];
      if (rules.meters && Object.hasOwn(rules.meters, name2)) return meterPart(rules.state[rules.meters[name2].id], state[rules.meters[name2].id], rules.meters[name2].part);
      if (Object.hasOwn(state, name2)) return state[name2];
      if (Object.hasOwn(rules.sets, name2)) return rules.sets[name2];
      if (Object.hasOwn(rules.tables, name2)) return rules.tables[name2];
      throw new Error("the rules read " + name2 + " before working it out: a fault in this card's rules, not in the values given, so other values will not help");
    },
    attr(name2, key) {
      const item = items.find((row) => row.id === name2), option = item?.kind === "options" ? item.options[values[name2]] : null;
      if (!option || !Object.hasOwn(option, key)) throw new Error(name2 + "." + key + " is not declared");
      return option[key];
    }
  };
}
function entryName(row, key) {
  if (row.entries) {
    if (!row.entries.includes(key)) throw new Error(row.label + " has no entry " + JSON.stringify(key) + "; entries: " + row.entries.join(", "));
    return key;
  }
  if (typeof key !== "string" || !key.trim() || key.length > 80 || /[/~]/.test(key) || key.startsWith("$") || FORBIDDEN_SEGMENTS.has(key)) throw new Error(row.label + ": " + JSON.stringify(key) + " cannot name an entry (1\u201380 characters, no / or ~)");
  if (/^\d+$/.test(key)) throw new Error(row.label + ": " + JSON.stringify(key) + ' cannot name an entry: a name of only digits is read as an index; put a word in it, e.g. "\u4EFB\u52A1' + key + '"');
  return key;
}
function readItem(item, given, scope, state) {
  const where = item.label + " (" + item.id + ")";
  const bad = (what) => {
    throw new Error(where + " " + what);
  };
  switch (item.kind) {
    case "int": {
      const min = evaluate(item.min, scope), max = evaluate(item.max, scope), value = given ?? (item.default ? evaluate(item.default, scope) : void 0);
      return Number.isInteger(value) && value >= min && value <= max ? value : bad("must be a whole number from " + min + " to " + max);
    }
    case "options": {
      const value = given ?? item.defaultValue, byLabel = Object.entries(item.options).find(([, option]) => option.label === value)?.[0];
      if (byLabel !== void 0 && !Object.hasOwn(item.options, value)) return byLabel;
      return Object.hasOwn(item.options, value ?? "") ? value : bad("must be one of: " + Object.entries(item.options).map(([id, option]) => id === option.label ? id : id + " (" + option.label + ")").join(", "));
    }
    case "set": {
      const names = scope.get(item.set), value = given ?? item.defaultValue;
      return names.includes(value) ? value : bad("must be one of: " + names.join(", "));
    }
    case "pick": {
      const names = scope.get(item.set), min = evaluate(item.min, scope), max = evaluate(item.max, scope), value = given ?? [];
      return Array.isArray(value) && value.length >= min && value.length <= max && value.every((name2) => names.includes(name2)) ? [...value] : bad("must list " + (min === max ? min : min + " to " + max) + " of: " + names.join(", "));
    }
    case "keyOf": {
      const names = Object.keys(state[item.of]);
      return names.includes(given) ? given : bad(names.length ? "must be one of: " + names.join(", ") : "has no entries to pick from yet");
    }
    case "among": {
      const names = amongOf(item, scope);
      return names.includes(given) ? given : bad(names.length ? "must be one of: " + names.join(", ") : "has nothing to pick from yet");
    }
    case "text":
      return item.free ? typeof given === "string" && given.trim() && given.trim().length <= item.max && !/[\u0000-\u0008\u000b-\u001f]/.test(given) ? given.trim() : bad("must be a text of at most " + item.max + " characters") : typeof given === "string" && given.trim() && given.trim().length <= item.max && !/[/~\u0000-\u001f]/.test(given) ? given.trim() : bad("must be a name of at most " + item.max + " characters, without / or ~");
    case "boolean": {
      const value = given ?? item.defaultValue;
      return typeof value === "boolean" ? value : bad("must be true or false");
    }
  }
}
function amongOf(item, scope) {
  const names = evaluate(item.among, scope);
  if (Array.isArray(names)) return names.map(String);
  if (names && typeof names === "object") return Object.keys(names);
  throw new Error(item.label + " (" + item.id + "): among gives a list or a map, got " + JSON.stringify(names));
}
function memberValues(prepared, state, name2, steps) {
  const { action, values, actor } = prepared;
  if (!actor || name2 === actor.who) return values;
  const own = { ...values }, scope = scopeOf(rulesFor(actor.base, name2), action, viewOf(actor.base, state, name2), own);
  for (const step of steps(action)) own[step.name] = runStep(step, scope, own);
  return own;
}
var stepsBefore = (action) => action.before;
var stepsAll = (action) => [...action.before, ...action.sequence.filter((item) => !item.kind), ...action.after];
var memberScope = (prepared, state, name2, steps) => {
  const { action, actor } = prepared, own = memberValues(prepared, state, name2, steps);
  return own === prepared.values ? prepared.scope : scopeOf(rulesFor(actor.base, name2), action, viewOf(actor.base, state, name2), own);
};
function runStep(step, scope, values) {
  if (step.value) return evaluate(step.value, scope);
  const keys = evaluate(step.each, scope);
  let total = step.fold === "sum" ? 0 : null;
  for (const key of Array.isArray(keys) ? keys : Object.keys(keys ?? {})) {
    values.key = key;
    if (step.when && !evaluate(step.when, scope)) continue;
    const value = evaluate(step.of, scope);
    if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(step.name + ": each entry gives a number, got " + JSON.stringify(value) + " for " + key);
    total = step.fold === "sum" ? total + value : total === null ? value : Math[step.fold](total, value);
  }
  delete values.key;
  return total;
}
function available(rules, state) {
  const scope = scopeOf(rules, null, state, {});
  return Object.values(rules.actions).filter((row) => !row.when || evaluate(row.when, scope));
}
function prepare2(rules, state, request, seed, actor = null) {
  const action = rules.actions[request.action];
  const now = () => available(rules, state).map((row) => row.id + " (" + row.label + ")").join(", ") || "none";
  if (!action) throw new Error("no action " + JSON.stringify(request.action) + "; available now: " + now());
  if (action.when && !evaluate(action.when, scopeOf(rules, null, state, {}))) throw new Error(action.label + " (" + action.id + ") is not available now; available now: " + now());
  const values = {}, scope = scopeOf(rules, action, state, values), given = request.params && typeof request.params === "object" ? request.params : {};
  for (const name2 of Object.keys(given)) if (!action.params.some((row) => row.id === name2)) throw new Error(action.label + " takes no parameter " + name2 + "; " + (action.params.length ? "its parameters, written by the name before the brackets: " + action.params.map((row) => row.id === row.label ? row.id : row.id + " (" + row.label + ")").join(", ") + ', e.g. params: {"' + action.params[0].id + '": \u2026}' : "it takes none: give no params"));
  for (const param of action.paramOrder) {
    if (param.when && !evaluate(param.when, scope)) {
      values[param.id] = null;
      continue;
    }
    values[param.id] = readItem(param, given[param.id], scope, state);
  }
  const draw = seededDraw(seed), dice = {}, faces = {};
  values[READ] = {};
  const roll = (name2, count, sides) => {
    if (!Number.isInteger(count) || count < 0 || count > 100 || !Number.isInteger(sides) || sides < 2 || sides > 1e3) throw new Error(action.label + ": dice " + name2 + " must be 0-100 dice of 2-1000 sides");
    return Array.from({ length: count }, () => draw(sides));
  };
  for (const [name2, spec] of Object.entries(action.dice)) {
    const look = { ...spec.mark ? { mark: spec.mark } : {}, ...spec.markColor ? { markColor: spec.markColor } : {}, ...spec.look ? { look: spec.look } : {}, ...spec.order ? { order: spec.order } : {} };
    if (!spec.terms) {
      const sides = evaluate(spec.sides, scope);
      values[name2] = roll(name2, evaluate(spec.count, scope), sides);
      const read = spec.read ? readPool(spec.read, values[name2], scope) : null;
      if (read) values[READ][name2] = read;
      if (values[name2].length) {
        dice[name2] = values[name2];
        faces[name2] = { sides, ...look, ...read ? { read: spec.read.how, value: read.value, flags: read.flags } : {} };
      }
      continue;
    }
    const sums = [], all = [], sidesOf = [];
    for (const term of spec.terms) {
      const sides = evaluate(term.sides, scope), rolled = roll(name2, evaluate(term.count, scope), sides);
      sums.push(rolled.reduce((total2, face) => total2 + face, 0));
      all.push(...rolled);
      sidesOf.push(...rolled.map(() => sides));
    }
    if (all.length > 100) throw new Error(action.label + ": dice " + name2 + " rolls more than 100 dice");
    const termScope = { get: (id) => id.startsWith(ROLL_TERM) ? sums[Number(id.slice(1))] : scope.get(id), attr: scope.attr };
    const total = evaluate(spec.roll, termScope);
    if (typeof total !== "number" || !Number.isFinite(total)) throw new Error(action.label + ": dice " + name2 + " gives " + JSON.stringify(total) + ", not a number");
    values[name2] = total;
    dice[name2] = all;
    faces[name2] = { sides: sidesOf.every((sides) => sides === sidesOf[0]) ? sidesOf[0] ?? evaluate(spec.terms[0].sides, scope) : sidesOf, roll: rollText(spec, scope, termScope), total, ...look };
  }
  for (const step of action.before) values[step.name] = runStep(step, scope, values);
  for (const rule of action.require) {
    if (!rule.for) {
      if (!evaluate(rule.when, scope)) throw new Error(render(rule.message, scope));
      continue;
    }
    const listed = evaluate(rule.for, scope);
    for (const member of Array.isArray(listed) ? listed : Object.keys(listed ?? {})) {
      const seen = memberScope({ action, values, scope, actor }, state, member, stepsBefore);
      if (!evaluate(rule.when, seen)) throw new Error(render(rule.message, seen));
    }
  }
  const tags = action.tags.map((parts) => render(parts, scope)).filter((tag) => tag.trim());
  return {
    action,
    values,
    scope,
    dice,
    faces,
    tags,
    hidden: action.hidden ? Boolean(evaluate(action.hidden, scope)) : false,
    params: Object.fromEntries(action.params.filter((row) => values[row.id] !== null).map((row) => [row.id, values[row.id]]))
  };
}
function listChoice(choice, scope, state) {
  if (choice.when && !evaluate(choice.when, scope)) return null;
  const row = { id: choice.id, label: choice.label, kind: choice.kind, ...choice.by === "gm" ? { by: "gm" } : {}, ...choice.hint ? { hint: render(choice.hint, scope) } : {} };
  if (choice.kind === "int") {
    row.min = evaluate(choice.min, scope);
    row.max = evaluate(choice.max, scope);
    row.default = choice.default ? evaluate(choice.default, scope) : row.min;
    if (row.min === row.max) return null;
  } else if (choice.kind === "options") {
    row.options = Object.fromEntries(Object.entries(choice.options).map(([id, option]) => [id, option.label]));
    row.default = choice.defaultValue ?? Object.keys(choice.options)[0];
    const hints = Object.entries(choice.options).filter(([, option]) => typeof option.hint === "string");
    if (hints.length) row.hints = Object.fromEntries(hints.map(([id, option]) => [id, option.hint]));
  } else if (choice.kind === "set") {
    row.options = scope.get(choice.set);
    row.default = choice.defaultValue ?? row.options[0];
  } else if (choice.kind === "pick") {
    row.options = scope.get(choice.set);
    row.min = evaluate(choice.min, scope);
    row.max = evaluate(choice.max, scope);
  } else if (choice.kind === "keyOf") {
    row.options = Object.keys(state[choice.of]);
    if (!row.options.length) return null;
    row.default = row.options[0];
  } else row.default = choice.defaultValue;
  return row;
}
function closedValue(choice, scope) {
  if (choice.kind === "int") return choice.when && !evaluate(choice.when, scope) ? 0 : evaluate(choice.min, scope);
  return choice.kind === "pick" ? [] : choice.kind === "boolean" ? false : null;
}
function walkChoices(action, scope, state, values, answers, fill) {
  const asked = [], open = [], unknown = /* @__PURE__ */ new Set(), closed = /* @__PURE__ */ new Set();
  for (const item of action.sequence) {
    if (item.reads.some((name2) => unknown.has(name2))) {
      const row2 = item.kind ? followUp(item, open, unknown, scope, state, values) : null;
      if (row2) open.push(row2);
      unknown.add(item.kind ? item.id : item.name);
      continue;
    }
    if (!item.kind) {
      values[item.name] = runStep(item, scope, values);
      continue;
    }
    const row = listChoice(item, scope, state);
    if (!row) {
      values[item.id] = closedValue(item, scope);
      closed.add(item.id);
      continue;
    }
    if (Object.hasOwn(answers, item.id) || fill(item)) {
      values[item.id] = readItem(item, answers[item.id] ?? (item.kind === "pick" ? void 0 : row.default), scope, state);
      asked.push(row);
      continue;
    }
    open.push(row);
    unknown.add(item.id);
  }
  return { asked, open, unknown, closed };
}
function followUp(item, open, unknown, scope, state, values) {
  const waits = item.reads.filter((name2) => unknown.has(name2));
  const parent = waits.length === 1 && item.whenOnly.includes(waits[0]) ? open.find((row2) => row2.id === waits[0] && !row2.follows) : null;
  if (!parent || !["options", "set", "boolean"].includes(parent.kind)) return null;
  const all = parent.kind === "options" ? Object.keys(parent.options) : parent.kind === "set" ? parent.options : [true, false];
  const fits = all.filter((value) => {
    values[parent.id] = value;
    return Boolean(evaluate(item.when, scope));
  });
  values[parent.id] = fits.includes(parent.default) ? parent.default : fits[0];
  const row = fits.length ? listChoice(item, scope, state) : null;
  delete values[parent.id];
  return row ? { ...row, follows: { id: parent.id, values: fits } } : null;
}
function boundOf(rules, state, row, which, key) {
  if (!row[which]) return null;
  return evaluate(row[which], { get: (name2) => name2 === "key" ? key : scopeOf(rules, null, state, {}).get(name2), attr() {
    throw new Error("bounds read variables only");
  } });
}
function meterAfter(rules, state, spec, key, named, old, part, n, strict) {
  if (!Number.isInteger(n)) throw new Error(named + ' is "current/cap" in whole numbers: the rules worked out ' + JSON.stringify(n) + " for its " + (part === "cap" ? "cap" : "current") + "; the card's formula has to give a whole number (floor, ceil)");
  const was = parseMeter(old ?? entryInitial(spec, key)), low = boundOf(rules, state, spec, "min", key) ?? 0;
  let cap = spec.cap ? ruledCap(rules, state, spec, key, named) : part === "cap" ? n : was.cap, cur = part === "cap" ? was.cur : n;
  if (!spec.cap) {
    const max = boundOf(rules, state, spec, "max", key);
    if (cap < low || max !== null && cap > max) {
      if (strict) throw new Error(named + "'s cap is " + was.cap + " and must stay within " + low + ".." + (max ?? "\u221E") + ", not " + cap);
      cap = cap < low ? low : max;
    }
  }
  if (cur < low || cur > cap) {
    if (strict) throw new Error(named + " is " + meterText(was.cur, was.cap) + " and its current must stay within " + low + ".." + cap + " (its cap), not " + cur);
    cur = cur < low ? low : cap;
  }
  return meterText(cur, cap);
}
function ruledCap(rules, state, spec, key, named) {
  const cap = boundOf(rules, state, spec, "cap", key);
  if (!Number.isInteger(cap)) throw new Error(named + "'s cap (cap) must work out to a whole number, got " + JSON.stringify(cap));
  return cap;
}
function recapped(rules, view, row, value, named) {
  const one = (entry, key) => {
    const meter = parseMeter(entry), at2 = named + (key === null ? "" : "\xB7" + key), cap = ruledCap(rules, view, row, key, at2);
    if (!meter || meter.cap === cap && meter.cur <= cap) return entry;
    if (meter.cur > cap && row.strict) throw new Error(at2 + " is " + entry + ": its cap is now " + cap + " and the current would be over it; it is strict, so this is refused");
    return meterText(Math.min(meter.cur, cap), cap);
  };
  return row.keys ? Object.fromEntries(Object.entries(value ?? {}).map(([key, entry]) => [key, one(entry, key)])) : one(value, null);
}
function resolve(rules, state, prepared, answers, fill) {
  const { action, values, scope } = prepared;
  const walk = walkChoices(action, scope, state, values, answers, fill);
  for (const name2 of Object.keys(answers)) {
    if (walk.asked.some((row) => row.id === name2) || walk.closed.has(name2)) continue;
    const open = walk.open.map((row) => row.id);
    throw new Error("nothing to choose for " + name2 + (open.length ? " now; open choices: " + open.join(", ") : "; under the card's current rules this action has no open choice: op=choose with an empty choice settles it, then follow its stop"));
  }
  if (walk.open.length) {
    for (const step of action.after) walk.unknown.add(step.name);
    return { waiting: walk };
  }
  return { done: finish(rules, state, prepared, walk.asked) };
}
function finish(rules, state, prepared, asked) {
  const { action, values, scope, actor } = prepared;
  for (const step of action.after) values[step.name] = runStep(step, scope, values);
  for (const rule of action.ensure) if (!evaluate(rule.when, scope)) throw new Error(render(rule.message, scope));
  let { faces, reads } = struckFaces(action, prepared, /* @__PURE__ */ new Set());
  for (const [name2, spec] of Object.entries(action.dice)) {
    if (!spec.adjusted || !faces[name2]) continue;
    const turned = adjustPool(spec.read.faces, faces[name2].sides, reads[name2], prepared.dice[name2], evaluate(spec.adjusted, scope));
    if (turned) faces = { ...faces, [name2]: { ...faces[name2], ...turned } };
  }
  const outcome = action.outcomes.find((row) => row.when === null || evaluate(row.when, scope)) || null;
  values.outcome = outcome ? outcome.id : null;
  const valuesOf = /* @__PURE__ */ new Map(), scopes = /* @__PURE__ */ new Map();
  const ofMember = (name2) => {
    if (!valuesOf.has(name2)) valuesOf.set(name2, memberValues(prepared, state, name2, stepsAll));
    return valuesOf.get(name2);
  };
  const scopeFor = (name2) => {
    if (!scopes.has(name2)) scopes.set(name2, memberScope(prepared, state, name2, stepsAll));
    return scopes.get(name2);
  };
  const shown2 = { text: render(outcome?.text || action.text, scope), stop: render(outcome?.stop || action.stop, scope), report: reportOf(action.report, scope, null, scopeFor) };
  const next = structuredClone(state), changes = [];
  if (actor?.enlist) {
    const member = memberSkeleton(actor.base);
    changes.push({ path: actor.base.party.path + "/" + actor.who, label: actor.base.party.label + "\xB7" + actor.who, to: member });
    next[MEMBERS][actor.who] = readMember(actor.base, member);
  }
  const born = /* @__PURE__ */ new Set();
  const write = (next2, row, key, field, to, strict, label, part = "cur") => {
    const spec = field ? row.fields[field] : row, name2 = row.label + (key === null ? "" : "\xB7" + key) + (field ? "\xB7" + spec.label : "");
    const placed = name2 + " (" + (key === null ? row.path : entryPath(row, row.path, key)) + (field ? "/" + field : "") + ")";
    const old = field ? next2[row.id][key]?.[field] : key === null ? next2[row.id] : next2[row.id][key];
    strict = strict || spec.strict;
    if (to !== void 0 && !primitive(to)) throw new Error(name2 + ": a value is a number, text or true/false, got " + JSON.stringify(to));
    if (spec.meter && to !== void 0) to = meterAfter(rules, next2, spec, key, placed, old, part, to, strict);
    else if (typeof to === "number") {
      if (spec.integer && !Number.isInteger(to)) throw new Error(placed + " takes whole numbers: the rules worked out " + to + "; the card's formula has to give a whole number (floor, ceil)");
      const min = boundOf(rules, next2, spec, "min", key), max = boundOf(rules, next2, spec, "max", key);
      if (min !== null && to < min || max !== null && to > max) {
        if (strict) throw new Error(name2 + " is " + old + " and must stay within " + (min ?? "\u2212\u221E") + ".." + (max ?? "\u221E"));
        to = min !== null && to < min ? min : max;
      }
    }
    if (to !== void 0 && spec.values && !spec.values.includes(to)) throw new Error(name2 + " must be one of " + spec.values.map((value) => JSON.stringify(value)).join(", ") + ", not " + JSON.stringify(to));
    if (old === to && !(field && next2[row.id][key] === void 0)) return;
    const from = key === null ? next2[row.id] : next2[row.id][key];
    const entryAt = key === null ? row.path : entryPath(row, row.path, key);
    if (field && to !== void 0 && from !== void 0 && !born.has(entryAt)) {
      next2[row.id] = { ...next2[row.id], [key]: { ...from, [field]: to } };
      const named2 = label ? (row.member ? row.member + "\xB7" : "") + label : row.changeLabel;
      changes.push({
        path: entryAt + "/" + field,
        label: named2 ? named2.replaceAll("{key}", key) : row.label + "\xB7" + key + "\xB7" + spec.label,
        ...old === void 0 ? {} : { from: old },
        to,
        ...changeSecrecy(row)
      });
      return;
    }
    if (field && from === void 0) born.add(entryAt);
    if (field) to = { ...from ?? fieldDefaults(row), [field]: to };
    if (key === null) next2[row.id] = to;
    else {
      next2[row.id] = { ...next2[row.id] };
      if (to === void 0) delete next2[row.id][key];
      else next2[row.id][key] = to;
    }
    const named = label ? (row.member ? row.member + "\xB7" : "") + label : row.changeLabel, shown3 = named ? named.replaceAll("{key}", key ?? "") : row.label + (key === null ? "" : "\xB7" + key);
    changes.push({ path: key === null ? row.path : entryPath(row, row.path, key), label: shown3, ...from === void 0 ? {} : { from }, ...to === void 0 ? {} : { to }, ...changeSecrecy(row) });
  };
  const runEffect = (effect, next2, rules2, values2 = prepared.values) => {
    const row = rules2.state[effect.var], live = scopeOf(rules2, action, next2, values2);
    const apply2 = (key) => {
      values2.key = key;
      if (effect.when && !evaluate(effect.when, live)) return;
      if (key !== null) key = entryName(row, key);
      const held = effect.field ? (next2[row.id][key] ?? fieldDefaults(row))[effect.field] : key === null ? next2[row.id] : next2[row.id][key];
      const from = row.meter ? parseMeter(held ?? entryInitial(row, key))[effect.part] : held;
      write(next2, row, key, effect.field, effect.remove ? void 0 : effect.set ? evaluate(effect.set, live) : (from ?? 0) + evaluate(effect.add, live), effect.strict, effect.changeLabel, effect.part);
    };
    if (effect.each) {
      const keys = evaluate(effect.each, live) ?? [];
      for (const key of Array.isArray(keys) ? keys : Object.keys(keys)) apply2(key);
    } else apply2(effect.key ? evaluate(effect.key, live) : null);
    delete values2.key;
  };
  const own = actor ? Object.values(actor.base.state).filter((row) => row.per === "member").map((row) => row.id) : [];
  const keep = (next2, who) => {
    next2[MEMBERS][who] = { ...next2[MEMBERS][who], ...Object.fromEntries(own.map((id) => [id, next2[id]])) };
  };
  for (const effect of action.effects) {
    if (!effect.for) {
      runEffect(effect, next, rules);
      continue;
    }
    const listed = evaluate(effect.for, scopeOf(rules, action, next, values));
    for (const member of Array.isArray(listed) ? listed : Object.keys(listed ?? {})) {
      if (!Object.hasOwn(next[MEMBERS], member)) throw new Error(actor.base.party.label + " has no member " + JSON.stringify(member));
      if (member === actor.who) {
        runEffect(effect, next, rules);
        continue;
      }
      keep(next, actor.who);
      const seen = viewOf(actor.base, next, member);
      runEffect(effect, seen, rulesFor(actor.base, member), ofMember(member));
      keep(seen, member);
      next[MEMBERS][member] = seen[MEMBERS][member];
    }
  }
  if (actor) keep(next, actor.who);
  if (actor?.enlist) {
    const at2 = actor.base.party.path + "/" + actor.who, row = changes.find((change) => change.path === at2);
    const place = (rel, value, merge) => {
      const parts = rel.slice(1).split("/"), parent = parts.slice(0, -1).reduce((node, key) => node[key], row.to);
      parent[parts.at(-1)] = merge ? { ...parent[parts.at(-1)], ...value } : value;
    };
    for (const own2 of Object.values(actor.base.state).filter((own3) => own3.per === "member")) {
      if (own2.spread) for (const [key, value] of Object.entries(next[own2.id])) place(entryPath(own2, own2.rel, key), value);
      else place(own2.rel, next[own2.id], !!own2.keys);
    }
    changes.splice(0, changes.length, ...changes.filter((change) => !change.path.startsWith(at2 + "/")));
  }
  const whole = actor && actor.who !== actor.base.party.player ? viewOf(actor.base, next) : next;
  const valueOf = (row, view) => {
    const to = evaluate(row.value, scopeOf(rules, null, view, {}));
    if (!primitive(to)) throw new Error(row.label + ": a value is a number, text or true/false, got " + JSON.stringify(to));
    return to;
  };
  for (const id of rules.order) {
    const row = rules.derived[id];
    if (row.per === "member") {
      const base = actor.base;
      for (const name2 of Object.keys(next[MEMBERS])) {
        const from = next[MEMBERS][name2][id], to2 = valueOf(row, viewOf(base, next, name2));
        if (from === to2) continue;
        changes.push({ path: base.party.path + "/" + name2 + row.rel, label: (name2 === base.party.player ? "" : name2 + "\xB7") + row.label, ...from === void 0 ? {} : { from }, to: to2, ...changeSecrecy(row) });
        next[MEMBERS][name2] = { ...next[MEMBERS][name2], [id]: to2 };
        if (name2 === base.party.player) whole[id] = to2;
        if (name2 === actor.who) next[id] = to2;
      }
      continue;
    }
    const to = valueOf(row, whole);
    if (next[id] !== to) {
      changes.push({ path: row.path, label: row.label, ...next[id] === void 0 ? {} : { from: next[id] }, to, ...changeSecrecy(row) });
      next[id] = whole[id] = to;
    }
  }
  const recap = (row, value, view, path, label) => {
    const to = recapped(rules, view, row, value, label + " (" + path + ")");
    for (const key of row.keys ? Object.keys(to) : [null]) {
      const before = key === null ? value : value[key], after = key === null ? to : to[key];
      if (before !== after) changes.push({ path: key === null ? path : entryPath(row, path, key), label: label + (key === null ? "" : "\xB7" + key), from: before, to: after, ...changeSecrecy(row) });
    }
    return to;
  };
  for (const row of Object.values(rules.state).filter((row2) => row2.meter && row2.cap)) {
    if (row.per !== "member") {
      next[row.id] = whole[row.id] = recap(row, next[row.id], whole, row.path, row.label);
      continue;
    }
    const base = actor.base;
    for (const name2 of Object.keys(next[MEMBERS])) {
      const to = recap(base.state[row.id], next[MEMBERS][name2][row.id], viewOf(base, next, name2), base.party.path + "/" + name2 + row.rel, (name2 === base.party.player ? "" : name2 + "\xB7") + base.state[row.id].label);
      next[MEMBERS][name2] = { ...next[MEMBERS][name2], [row.id]: to };
      if (name2 === base.party.player) whole[row.id] = to;
      if (name2 === actor.who) next[row.id] = to;
    }
  }
  return {
    outcome: outcomeOf(outcome),
    show: showOf(outcome),
    ...shown2,
    changes: mergeChanges(changes),
    faces,
    chosen: Object.fromEntries(asked.map((row) => [row.id, values[row.id]]))
  };
}
var outcomeOf = (row) => row ? { id: row.id, label: row.label, ...row.tone ? { tone: row.tone } : {} } : null;
function reportOf(entries, scope, unknown = null, scopeFor = null) {
  const report = {};
  for (const row of entries) {
    if (unknown && row.reads.some((name2) => unknown.has(name2))) {
      if (row.main) report[row.id] = { label: row.label, main: true, pending: true };
      continue;
    }
    if (row.for) {
      if (!scopeFor) continue;
      const listed = evaluate(row.for, scope), members = {};
      for (const name2 of Array.isArray(listed) ? listed : Object.keys(listed ?? {})) {
        const seen = scopeFor(name2);
        if (!row.when || evaluate(row.when, seen)) members[name2] = evaluate(row.value, seen);
      }
      if (Object.keys(members).length) report[row.id] = { label: row.label, value: Object.entries(members).map(([name2, value2]) => name2 + "\uFF1A" + shown(value2)).join("\uFF1B"), members, ...row.secret ? { secret: true } : {} };
      continue;
    }
    if (row.when && !evaluate(row.when, scope)) continue;
    const value = evaluate(row.value, scope), steps = stepsOf(row, value, scope);
    report[row.id] = {
      label: row.label,
      value,
      ...row.secret ? { secret: true } : {},
      ...row.main ? { main: true } : {},
      ...row.target ? { target: { label: row.target.label, value: evaluate(row.target.value, scope), need: row.target.need } } : {},
      ...steps ? { steps } : {}
    };
  }
  return report;
}
function stepsOf(row, value, scope) {
  if (!row.steps.length) return null;
  const [start, ...rest] = row.steps.map((step) => step.when && !evaluate(step.when, scope) ? null : { label: step.label, value: evaluate(step.value, scope) });
  const shown2 = [start, ...rest.filter((step) => step && step.value !== 0)];
  const total = shown2.reduce((sum, step) => typeof step.value === "number" && typeof sum === "number" ? sum + step.value : NaN, 0);
  if (total !== value) throw new Error("report " + row.id + ": its steps add up to " + total + ", not its value " + JSON.stringify(value) + " (" + shown2.map((step) => step.label + " " + step.value).join(", ") + ")");
  return shown2.length > 1 ? shown2 : null;
}
function mergeChanges(changes) {
  const rows = /* @__PURE__ */ new Map();
  for (const row of changes) {
    const first = rows.get(row.path);
    if (!first) {
      rows.set(row.path, { ...row });
      continue;
    }
    if (Object.hasOwn(row, "to")) first.to = row.to;
    else delete first.to;
  }
  return [...rows.values()].filter((row) => JSON.stringify(row.from) !== JSON.stringify(row.to));
}
var showOf = (outcome) => outcome?.show ? { show: { effect: outcome.show, label: outcome.label } } : {};
function decidedOutcome(action, scope, unknown) {
  for (const row of action.outcomes) {
    if (row.reads.some((name2) => unknown.has(name2) || name2 === "outcome")) return null;
    if (row.when === null || evaluate(row.when, scope)) return row;
  }
  return null;
}
function headOf(prepared, seed) {
  const { action, params, dice, faces, scope, tags, hidden, actor } = prepared;
  return {
    action: action.id,
    label: action.label,
    ...actor && (actor.enlist || actor.who !== actor.base.party.player) ? { who: actor.who } : {},
    ...action.title ? { title: render(action.title, scope) } : {},
    ...tags.length ? { tags } : {},
    ...hidden ? { hidden: true } : {},
    ...action.page ? { page: action.page } : {},
    ...action.perform ? { perform: action.perform } : {},
    ...action.internal ? { internal: true } : {},
    ...Object.keys(params).length ? { params } : {},
    ...Object.keys(dice).length ? { seed, dice, faces } : {}
  };
}
var compact = (record) => Object.fromEntries(Object.entries(record).filter(([, value]) => value !== void 0 && value !== null && !(typeof value === "object" && !Array.isArray(value) && !Object.keys(value).length)));
var PREVIEW_ALL = 12;
var PREVIEW_SCAN = 200;
function previews(rules, state, request, seed, made, choice, open, actor) {
  if (choice.by === "gm") return;
  const parent = choice.follows && open.find((row) => row.id === choice.follows.id);
  if (parent) made = { ...made, [parent.id]: choice.follows.values.includes(parent.default) ? parent.default : choice.follows.values[0] };
  const wide = choice.kind === "int" && choice.max - choice.min > PREVIEW_ALL;
  const values = choice.kind === "int" ? choice.max - choice.min > PREVIEW_SCAN ? [] : Array.from({ length: choice.max - choice.min + 1 }, (_, index) => choice.min + index) : choice.kind === "options" ? Object.keys(choice.options) : choice.kind === "set" ? choice.options : choice.kind === "boolean" ? [true, false] : [];
  if (!values.length) return;
  let rows = [];
  for (const value of values) {
    let done;
    try {
      done = resolve(rules, state, { ...prepare2(rules, state, request, seed, actor), actor }, { ...made, [choice.id]: value }, () => true).done;
    } catch {
      continue;
    }
    const main = Object.values(done.report || {}).find((row) => row.main);
    rows.push({
      value,
      outcome: done.outcome?.label ?? null,
      ...done.outcome?.tone ? { tone: done.outcome.tone } : {},
      ...main ? { main: main.value } : {},
      id: done.outcome?.id ?? null,
      changes: done.changes.filter((row) => typeof row.to !== "boolean").map((row) => ({ label: row.label, ...typeof row.from === "number" && typeof row.to === "number" ? { add: row.to - row.from } : { to: row.to }, ...row.secret ? { secret: true } : {}, ...row.masked ? { masked: true } : {}, ...row.internal ? { internal: true } : {} }))
    });
  }
  if (wide) {
    const best = /* @__PURE__ */ new Map();
    for (const row of rows) {
      const kept = best.get(row.id);
      if (!kept || Math.abs(row.value - choice.default) < Math.abs(kept.value - choice.default)) best.set(row.id, row);
    }
    rows = rows.filter((row) => best.get(row.id) === row);
  }
  choice.preview = rows.map(({ id, ...row }) => row);
}
function settleOrWait(rules, state, prepared, request, seed, answers, asking, ahead = false) {
  const head = headOf(prepared, seed), { action, scope, values, actor } = prepared;
  const teammate = Boolean(actor && actor.who !== actor.base.party.player), oneShot = teammate && !head.dice;
  const result = resolve(rules, state, prepared, answers, (item) => oneShot || Boolean(asking?.has(item.id) || ahead) && item.by !== "gm");
  if (result.done) {
    const done = result.done;
    return compact({ ...head, faces: done.faces, status: "settled", ...asking ? { choice: done.chosen } : {}, outcome: done.outcome, ...done.show, text: done.text, report: done.report, changes: done.changes, stop: done.stop });
  }
  const { open, asked, unknown } = result.waiting;
  const unreported = open.filter((row) => asking?.has(row.id));
  if (unreported.length) throw new Error(unreported.map((row) => row.label + " (" + row.id + ")").join(", ") + " is yours to report (by gm): judge it from the story and give it in choice, with the player's answers");
  const made = Object.fromEntries(asked.map((row) => [row.id, values[row.id]]));
  for (const choice of open) previews(rules, state, request, seed, made, choice, open, actor);
  const decided = decidedOutcome(action, scope, unknown);
  return compact({
    ...head,
    ...head.faces ? { faces: struckFaces(action, prepared, unknown).faces } : {},
    status: "awaiting",
    choice: made,
    ...showOf(decided),
    ...decided && action.outcomes.some((row) => row.tone) ? { decided: outcomeOf(decided) } : {},
    report: reportOf(action.report, scope, unknown),
    choices: open,
    stop: teammate ? awaitingStopTeammate(actor.who) : open.some((row) => row.by === "gm") ? AWAITING_STOP_GM : AWAITING_STOP
  });
}
function runRulesAction(rules, state, request, seed) {
  const { own, view, actor, ask } = actorOf(rules, state, request);
  const prepared = { ...prepare2(own, view, ask, seed, actor), actor };
  const teammate = Boolean(actor && actor.who !== rules.party.player), given = choiceOf(request.choice);
  if (teammate && Object.keys(prepared.dice).length && Object.keys(given).length) throw new Error(prepared.action.label + " rolls dice: " + actor.who + "'s choices are made after seeing them. Submit this act without choice; the result lists each choice with what every value does, then give " + actor.who + "'s choice with op=choose in this reply");
  return settleOrWait(own, view, prepared, ask, seed, teammate ? given : {}, null);
}
var choiceOf = (choice) => choice && typeof choice === "object" && !Array.isArray(choice) ? choice : {};
function actorOf(rules, state, request) {
  const action = rules.actions[request.action], given = request.params && typeof request.params === "object" ? request.params : {};
  const { who, ...params } = given;
  if (!rules.party) return { own: rules, view: state, actor: null, ask: request };
  if (!action?.member) {
    if (action && who !== void 0) throw new Error(action.label + " is not done by one " + rules.party.label + ": give no who");
    return { own: rules, view: viewOf(rules, state), actor: { who: rules.party.player, base: rules }, ask: request };
  }
  const members = Object.keys(state[MEMBERS]), ask = { ...request, params };
  if (action.enlist) {
    if (typeof who !== "string" || !who.trim() || who.trim().length > 40 || /[/~\u0000-\u001f]/.test(who) || who.startsWith("$") || FORBIDDEN_SEGMENTS.has(who)) throw new Error(action.label + ": who must be the new " + rules.party.label + "'s name, at most 40 characters, without / or ~");
    if (members.includes(who.trim())) throw new Error(action.label + ": " + who.trim() + " is already one of the " + rules.party.label + " (" + members.join(", ") + ")");
    const name3 = who.trim(), next = { ...state, [MEMBERS]: { ...state[MEMBERS], [name3]: readMember(rules, void 0) } };
    return { own: rulesFor(rules, name3), view: viewOf(rules, next, name3), actor: { who: name3, enlist: true, base: rules }, ask };
  }
  if (who === void 0 && members.length > 1) throw new Error(action.label + ": there are " + members.length + " " + rules.party.label + " now (" + members.join(", ") + "), so write who in params: " + rules.party.player + " for the player's own, a teammate's name for theirs");
  const name2 = who === void 0 ? rules.party.player : who;
  if (!members.includes(name2)) throw new Error(action.label + ": who must be one of the " + rules.party.label + ": " + members.join(", ") + (typeof who === "string" ? " (" + who + " is not one yet)" : ""));
  return { own: rulesFor(rules, name2), view: viewOf(rules, state, name2), actor: { who: name2, base: rules }, ask };
}
function chooseRulesAction(rules, state, record, choice = {}) {
  const seed = record.seed ?? 0, { own, view, actor, ask } = actorOf(rules, state, { action: record.action, params: { ...record.params, ...record.who ? { who: record.who } : rules.party && rules.actions[record.action]?.member ? { who: rules.party.player } : {} } });
  const given = choice && typeof choice === "object" ? choice : {}, asking = new Set((record.choices || []).map((row) => row.id));
  return settleOrWait(own, view, { ...prepare2(own, view, ask, seed, actor), actor }, ask, seed, { ...record.choice || {}, ...given }, asking, Object.keys(given).some((id) => !asking.has(id)));
}
function describeActions(rules, state) {
  return describeAvailableActions(rules, state, false);
}
function describeAvailableActions(rules, state, memberParams) {
  const view = viewOf(rules, state), scope = scopeOf(rules, null, view, {});
  if (!rules.party) return available(rules, view).map((action) => describeAction(rules, action, view, scope, {}));
  const members = view.members.map((name2) => {
    const member = viewOf(rules, state, name2, view.members);
    return { view: member, scope: scopeOf(rules, null, member, {}) };
  });
  return Object.values(rules.actions).flatMap((action) => {
    if (!action.member) return available(rules, view).includes(action) ? [describeAction(rules, action, view, scope, {})] : [];
    if (action.enlist) return !action.when || evaluate(action.when, scope) ? [describeAction(rules, action, view, scope, { who: { label: "\u65B0" + rules.party.label + "\u7684\u540D\u5B57", text: 40 } })] : [];
    const open = members.filter((member) => !action.when || evaluate(action.when, member.scope));
    if (!open.length) return [];
    const who = view.members.length > 1 ? "\uFF08\u5FC5\u987B\u5199\uFF1A\u73A9\u5BB6\u81EA\u5DF1\u7684\u5199 " + rules.party.player + "\uFF0C\u540C\u4E8B\u7684\u5199\u540C\u4E8B\u7684\u540D\u5B57\uFF09" : "\uFF08\u4E0D\u5199\u5C31\u662F\u73A9\u5BB6\u81EA\u5DF1\u7684 " + rules.party.player + "\uFF09";
    const extra = { who: { label: "\u54EA\u4F4D" + rules.party.label + who, oneOf: open.map((member) => member.view.who) } };
    return [describeAction(rules, action, view, scope, extra, memberParams ? open : null)];
  });
}
function describeAction(rules, action, view, scope, extra, members) {
  const describe = (item) => members ? describeMemberParam(rules, item, members) : describeItem(rules, item, view, scope);
  return compact({
    action: action.id,
    label: action.label,
    by: action.by,
    summary: action.summary,
    params: { ...extra, ...Object.fromEntries(action.params.map((param) => [param.id, describe(param)])) }
  });
}
function describeMemberParam(rules, item, members) {
  const first = describeItem(rules, item, members[0].view, members[0].scope);
  if (members.length === 1 || !["keyOf", "among", "int"].includes(item.kind)) return first;
  if (item.kind === "keyOf" && rules.state[item.of].per !== "member") return first;
  const variants = members.map(({ view, scope }, i) => {
    const { oneOf, min, max } = i ? describeItem(rules, item, view, scope) : first;
    return [view.who, compact({ oneOf, min, max })];
  });
  const signature = ({ oneOf, min, max }) => JSON.stringify({ oneOf: oneOf?.toSorted(), min, max });
  const shared = signature(variants[0][1]);
  if (variants.every(([, value]) => signature(value) === shared)) return first;
  const { label, int, onlyWhen } = first;
  return compact({ label, int, onlyWhen, byWho: Object.fromEntries(variants) });
}
function describeItem(rules, item, state, scope) {
  const when = item.when ? { onlyWhen: true } : {};
  if (item.kind === "set") return { label: item.label, oneOf: rules.sets[item.set], ...when };
  if (item.kind === "options") return { label: item.label, oneOf: Object.fromEntries(Object.entries(item.options).map(([id, option]) => [id, option.label])), ...when };
  if (item.kind === "keyOf") return { label: item.label, oneOf: Object.keys(state[item.of]), ...when };
  if (item.kind === "among") {
    try {
      return { label: item.label, oneOf: amongOf(item, scope), ...when };
    } catch {
      return { label: item.label, ...when };
    }
  }
  if (item.kind === "boolean") return { label: item.label, boolean: true, ...when };
  if (item.kind === "text") return { label: item.label, text: item.max, ...item.free ? { free: true } : {}, ...when };
  if (item.kind === "pick") return { label: item.label, pickFrom: rules.sets[item.set], ...when };
  let range = {};
  try {
    range = { min: evaluate(item.min, scope), max: evaluate(item.max, scope) };
  } catch {
  }
  return { label: item.label, int: true, ...range, ...when };
}
function describeRulesState(rules, state) {
  const shown2 = (row) => row.base ? Object.fromEntries(Object.entries(state[row.id]).filter(([key]) => !Object.hasOwn(rules.tables[row.base], key))) : state[row.id];
  const shared = Object.fromEntries([...Object.values(rules.state), ...Object.values(rules.derived)].filter((row) => row.per !== "member").map((row) => [row.label, shown2(row)]));
  if (!rules.party) return shared;
  const own = [...Object.values(rules.state), ...Object.values(rules.derived)].filter((row) => row.per === "member");
  return { ...shared, [rules.party.label]: Object.fromEntries(Object.entries(state[MEMBERS]).map(([name2, values]) => [name2, Object.fromEntries(own.map((row) => [row.label, values[row.id]]))])) };
}
var shown = (value) => value !== null && typeof value === "object" ? JSON.stringify(value) : String(value);

// tavern-plugin/mods/dice/plugin.mjs
var name = "dsh-tavern-mod-dice";
var inject = ["tavern"];
var tavernDiceRules = Object.freeze({ compileRulesV2, bindPlayer, readRulesState, runRulesAction, chooseRulesAction, foldRecords, describeActions, describeRulesState, TONES });
function apply(ctx) {
  ctx.tavern.registerMod(mod_default, { execution: runtime_exports, commands: [] });
  ctx.provide("tavernDiceRules", tavernDiceRules);
}
export {
  apply,
  inject,
  name,
  tavernDiceRules
};
