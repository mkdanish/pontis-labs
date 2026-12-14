// Every practice lab in the order the Labs page lists them, and the bank of exam labs.
import basics from './basics.js';
import switching from './switching.js';
import routing from './routing.js';
import services from './services.js';
import security from './security.js';
import troubleshoot from './troubleshoot.js';
import hard, { megaAll } from './hard.js';
import mega from './mega.js';
export const LABS = [...basics, ...switching, ...routing, ...services, ...security, ...troubleshoot, ...hard, ...mega, megaAll];
// the short labs that the exam simulation draws from
export { default as EXAM_LABS } from './exam.js';
