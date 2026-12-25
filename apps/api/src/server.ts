import { buildApp } from './app';
import { env } from './config/env';

async function main(): Promise<void> {
  const app = await buildApp();

  const shutdown = (signal: string): void => {
    app.log.info({ signal }, 'Arrêt gracieux en cours…');
    const force = setTimeout(() => {
      app.log.error('Arrêt forcé après 15 s.');
      process.exit(1);
    }, 15_000);
    force.unref();
    app
      .close()
      .then(() => process.exit(0))
      .catch((error) => {
        app.log.error({ err: error }, 'Erreur pendant l’arrêt.');
        process.exit(1);
      });
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  try {
    await app.listen({ port: env.API_PORT, host: env.API_HOST });
    app.log.info(
      {
        provider: app.llmSelection.provider.name,
        model: app.llmSelection.model,
        port: env.API_PORT,
      },
      'Prism Forge API prête',
    );
  } catch (error) {
    app.log.error({ err: error }, 'Échec du démarrage du serveur');
    process.exit(1);
  }
}

void main();
