import 'dotenv/config';

import fs from 'node:fs';
import http from 'node:http';
import { ApolloServer } from '@apollo/server';
import { ApolloServerPluginDrainHttpServer } from '@apollo/server/plugin/drainHttpServer';
import { expressMiddleware } from '@as-integrations/express5';
import cors from 'cors';
import express from 'express';
import { crearContexto } from './auth/context.js';
import { resolvers } from './graphql/resolvers.js';
import { conectarMongo } from './infrastructure/database/mongo.js';
import { conectarNeo4j } from './infrastructure/database/neo4j.js';
import { conectarRedis } from './infrastructure/database/redis.js';
import { conectarRabbitMQ } from './infrastructure/messaging/rabbitmq.js';
import { PerroModel } from './infrastructure/mongoose/PerroModel.js';
import { dogIdPage } from './services/dog-id-page.js';
import { publicBaseUrl } from './services/dog-id.js';
import { readHealth, writeHealth } from './services/health-sync.js';
import { graphqlCorsOptions } from './http/cors.js';

const typeDefs = fs.readFileSync(new URL('./graphql/schema.graphql', import.meta.url), 'utf8');

async function iniciarApp() {
  publicBaseUrl();
  const corsOptions = graphqlCorsOptions();
  await conectarMongo();
  await PerroModel.init();
  await conectarRedis();
  await conectarNeo4j();
  // RabbitMQ conserva el modo opcional del servidor existente.
  await conectarRabbitMQ();

  const app = express();
  app.disable('x-powered-by');
  const httpServer = http.createServer(app);
  const server = new ApolloServer({
    typeDefs,
    resolvers,
    plugins: [ApolloServerPluginDrainHttpServer({ httpServer })],
    includeStacktraceInErrorResponses: false
  });
  await server.start();
  app.get('/p/:public_id', dogIdPage);
  app.get('/salud/movil/:perroId', readHealth);
  app.put('/salud/movil/:perroId', writeHealth);
  app.use('/', cors(corsOptions), express.json(), expressMiddleware(server, { context: crearContexto }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(error.status === 400 ? 400 : 500).end();
  });
  const port = Number(process.env.PORT) || 4000;
  await new Promise((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(port, resolve);
  });
  console.log(`PAWLYAPP GraphQL listo en el puerto ${port}`);
}

iniciarApp();
