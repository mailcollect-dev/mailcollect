import { N as defineWebSocketHandler, O as detachSocket, P as attachSocket } from '../../../_/nitro.mjs';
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

const ws = defineWebSocketHandler({
  open(peer) {
    attachSocket(peer);
  },
  close(peer) {
    detachSocket(peer);
  }
});

export { ws as default };
//# sourceMappingURL=ws.mjs.map
