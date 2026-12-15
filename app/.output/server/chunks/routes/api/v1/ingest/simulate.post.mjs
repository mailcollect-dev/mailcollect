import { d as defineEventHandler, o as currentUser, f as fail, x as simulateIngest, b as audit, y as toSummary } from '../../../../_/nitro.mjs';
import 'node:crypto';
import 'unhead/server';
import '../../../../_/vue.mjs';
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

const simulate_post = defineEventHandler((event) => {
  const user = currentUser(event);
  if (user.id === "anonymous") fail("AUTH_REQUIRED", "Sign in to simulate ingest");
  const msg = simulateIngest();
  audit(user.email, "dev.simulate-ingest", msg.subject);
  return toSummary(msg, user.id);
});

export { simulate_post as default };
//# sourceMappingURL=simulate.post.mjs.map
