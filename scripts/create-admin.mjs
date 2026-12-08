import { db } from '../auth-api.mjs';
import { randomBytes, scryptSync } from 'node:crypto';
import { createInterface } from 'node:readline/promises';

const rl = createInterface({
  input: process.stdin,
  output: process.stdout
});

let pool;

try {
  const email = (await rl.question('E-mail: ')).trim().toLowerCase();
  const name = (await rl.question('Nome: ')).trim();
  const username = (await rl.question('Usuario administrativo: ')).trim();
  const password = await rl.question('Senha forte (entrada visivel): ');

  if (
    !/^\S+@\S+\.\S+$/.test(email) ||
    email.length > 254 ||
    name.length < 2 ||
    name.length > 160 ||
    !/^[a-zA-Z0-9_.-]{3,60}$/.test(username) ||
    password.length < 12 ||
    password.length > 128
  ) {
    throw new Error('Dados invalidos');
  }

  pool = db();

  const [existing] = await pool.execute(
    'SELECT id, email, username, role FROM users WHERE email=? OR username=?',
    [email, username]
  );

  if (existing.length) {
    throw new Error('E-mail ou usuario ja cadastrado. Nenhuma conta foi alterada.');
  }

  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');

  await pool.execute(
    "INSERT INTO users(name,username,email,password_hash,role) VALUES(?,?,?,?,'admin')",
    [name, username, email, `scrypt:${salt}:${hash}`]
  );

  console.log('Administrador criado com sucesso.');
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  rl.close();
  if (pool) await pool.end();
}
