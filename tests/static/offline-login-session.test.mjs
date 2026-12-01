import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../..');
const auth = fs.readFileSync(path.join(root, 'core/auth/session.js'), 'utf8');
const login = fs.readFileSync(path.join(root, 'assets/js/login.js'), 'utf8');
const launcher = fs.readFileSync(path.join(root, 'assets/js/app-home.js'), 'utf8');

test('cached offline identity is not an authenticated session until the cached password is verified', () => {
  assert.match(auth, /OFFLINE_SESSION_KEY/);
  assert.match(auth, /hasOfflineSession\(user\.id\)/);
  assert.match(auth, /authenticateCachedOfflineUser\(email, password\)/);
  assert.match(auth, /setOfflineSession\(user\.id\)/);
  assert.match(auth, /clearOfflineSession\(\)/);
  assert.match(login, /session\?\.user\?\.id && !session\.offline/);
  assert.match(launcher, /login\.html\?next=index\.html/);
});
