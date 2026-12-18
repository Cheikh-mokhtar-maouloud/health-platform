import 'reflect-metadata';
import { createApp } from './app';
import { config } from './config';
import { DemoService } from './demo';

void createApp().then(async (app) => {
  if (config.demo) await app.get(DemoService).seed();
  await app.listen(config.port);
  if (config.demo) console.log(`جاهز للتجربة: http://localhost:${config.port}`);
});
