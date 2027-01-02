import type { Powers } from '../powers';
import { Registry } from '../registry';
import { calculationModule } from './calculation';
import { accountModule, billModule, knowledgeModule, memoryModule } from './others';
import { alarmModule, deviceModule } from './operations';
import { projectModule } from './projects';
import { proposalModule } from './proposals';

/** A new module adds its line here; the model, the cards and the record then know it. */
export const createRegistry = (powers: Powers) => new Registry([projectModule(powers), calculationModule(powers), proposalModule(powers), deviceModule(powers), alarmModule(powers), knowledgeModule(powers), billModule(powers), memoryModule(powers), accountModule()]);
