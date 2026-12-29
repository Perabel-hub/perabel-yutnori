import { runWorker, type TableRoom } from '@perabel-hub/game-core';
import { execute } from './yutnori/yutnori.js';

await runWorker<TableRoom>('yutnori', execute);
