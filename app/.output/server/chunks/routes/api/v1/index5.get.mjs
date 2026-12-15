import { d as defineEventHandler, o as currentUser, J as parseListQuery, w as scopedMessages, a as db, y as toSummary } from '../../../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../../../_/vue.mjs';
import 'unhead/legacy';
import 'unhead/plugins';
import 'zod';
import 'node:http';
import 'node:https';
import 'node:events';
import 'node:buffer';
import 'node:fs';
import 'node:url';
import '@iconify/utils';
import 'consola';
import 'node:path';

const index_get = defineEventHandler((event) => {
  var _a, _b;
  const user = currentUser(event);
  const q = parseListQuery(event);
  const msgs = scopedMessages(user, { ...q}).reverse();
  const d = db();
  const keyOf = /* @__PURE__ */ new Map();
  const parent = /* @__PURE__ */ new Map();
  const ensure = (k) => {
    if (!parent.has(k)) parent.set(k, k);
  };
  const find = (k) => {
    ensure(k);
    let root = k;
    while (parent.get(root) !== root) root = parent.get(root);
    let cur = k;
    while (parent.get(cur) !== root) {
      const nx = parent.get(cur);
      parent.set(cur, root);
      cur = nx;
    }
    return root;
  };
  const union = (a, b) => {
    parent.set(find(a), find(b));
  };
  for (const m of msgs) {
    if (m.messageId) {
      ensure(m.id);
      if (keyOf.has(m.messageId)) union(m.id, keyOf.get(m.messageId));
      else keyOf.set(m.messageId, m.id);
    }
  }
  const nodeForMsg = (m) => m.id;
  for (const m of msgs) {
    ensure(m.id);
    for (const refId of [...(_a = m.references) != null ? _a : [], ...m.inReplyTo ? [m.inReplyTo] : []]) {
      const ownerId = keyOf.get(refId);
      if (ownerId && ownerId !== m.id) union(m.id, ownerId);
    }
  }
  const groups = /* @__PURE__ */ new Map();
  for (const m of msgs) {
    const root = find(nodeForMsg(m));
    const arr = (_b = groups.get(root)) != null ? _b : [];
    arr.push(m);
    groups.set(root, arr);
  }
  const threads = [];
  for (const arr of groups.values()) {
    arr.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
    const first = arr[0];
    const last = arr[arr.length - 1];
    if (!first || !last) continue;
    threads.push({
      id: first.id,
      subject: last.subject,
      messages: arr.map((m) => toSummary(m, user.id)),
      unreadCount: arr.filter((m) => {
        var _a2, _b2;
        return !((_b2 = (_a2 = d.states[user.id]) == null ? void 0 : _a2[m.id]) == null ? void 0 : _b2.read);
      }).length
    });
  }
  threads.sort((a, b) => {
    var _a2, _b2;
    const la = a.messages[a.messages.length - 1];
    const lb = b.messages[b.messages.length - 1];
    return ((_a2 = lb == null ? void 0 : lb.receivedAt) != null ? _a2 : "").localeCompare((_b2 = la == null ? void 0 : la.receivedAt) != null ? _b2 : "");
  });
  return threads;
});

export { index_get as default };
//# sourceMappingURL=index5.get.mjs.map
