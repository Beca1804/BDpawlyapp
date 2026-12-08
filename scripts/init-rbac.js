import 'dotenv/config';
import fs from 'node:fs/promises';
import mongoose from 'mongoose';
import {
  cerrarNeo4j,
  conectarNeo4j,
  obtenerSesionNeo4j
} from '../src/infrastructure/database/neo4j.js';
import { UsuarioModel, RazaModel } from '../src/infrastructure/mongoose/index.js';

const args = process.argv.slice(2);
const catalogOnly = args.length === 1 && args[0] === '--catalog-only';
if (args.length && !catalogOnly) {
  throw new Error('Uso: npm run init:rbac -- [--catalog-only]');
}

const session = obtenerSesionNeo4j();
try {
  if (!catalogOnly) {
    await mongoose.connect(process.env.MONGO_URI);
  }
  await conectarNeo4j();
  const cypher = await fs.readFile(new URL('./init/init-rbac.cql', import.meta.url), 'utf8');
  for (const statement of cypher.split(';').map((part) => part.trim()).filter(Boolean)) {
    await session.executeWrite((tx) => tx.run(statement));
  }

  if (catalogOnly) {
    console.log('Catálogo RBAC preparado.');
  } else {
    await vincularUsuarios(session);
    console.log('Catálogo RBAC y usuarios preparados.');
  }
} finally {
  try {
    await session.close();
  } finally {
    await Promise.all([cerrarNeo4j(), mongoose.disconnect()]);
  }
}

async function vincularUsuarios(session) {
  // Vincular cuentas existentes sin reemplazar sus roles previamente asignados.
  for (const user of await UsuarioModel.find()) {
    await session.run(`MERGE (u:User {id:$id}) SET u.email=$email
      WITH u WHERE NOT EXISTS { MATCH (u)-[:HAS_ROLE]->(:Role) }
      MATCH (r:Role {name:$role}) MERGE (u)-[:HAS_ROLE]->(r)`,
    {id:String(user._id),email:user.correo,role:user.rol==='ADMIN'?'ADMIN':'TUTOR'});
  }
  if (process.env.DEMO_PASSWORD) {
    for (const [role,email] of [['TUTOR','tutor@pawly.local'],['ADMIN','admin@pawly.local'],['SUPER_ADMIN','superadmin@pawly.local']]) {
      let user = await UsuarioModel.findOne({correo:email});
      if (!user) user = new UsuarioModel({nombre:`Demo ${role}`,correo:email,password:process.env.DEMO_PASSWORD,rol:role==='TUTOR'?'USUARIO':'ADMIN',estado:'ACTIVO'});
      else user.password=process.env.DEMO_PASSWORD;
      await user.save();
      await session.run(`MERGE (u:User {id:$id}) SET u.email=$email
        WITH u OPTIONAL MATCH (u)-[old:HAS_ROLE]->(:Role) DELETE old
        WITH DISTINCT u MATCH (r:Role {name:$role}) MERGE (u)-[:HAS_ROLE]->(r)`,{id:String(user._id),email,role});
    }
    if (!await RazaModel.exists({nombre:'Mestizo demo'})) await RazaModel.create({nombre:'Mestizo demo',tamanoPromedio:'MEDIANO',esperanzaVidaMin:10,esperanzaVidaMax:16});
  }
}
