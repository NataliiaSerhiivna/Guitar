import { db } from './adapters/db.js'; import { run } from './app/service.js'; import { screen } from './ui/screen.js'; export const app = [db, run, screen];
