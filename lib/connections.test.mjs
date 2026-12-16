import assert from "node:assert/strict";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url);
const { createConnection, deleteConnection, listConnections, updateConnection } =
  await jiti.import("./connections.ts");
const { buildSshArgs } = await jiti.import("./connection-manager.ts");
const { linkRemoteProject, listRemoteProjects, unlinkRemoteProject } =
  await jiti.import("./remote-projects.ts");

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "my-pi-connections-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const registry = join(root, "pi-web", "connections.json");
  const identity = join(root, "id_ed25519");
  await writeFile(identity, "test");
  return { registry, identity };
}

test("connection registry round-trips private SSH metadata", async (t) => {
  const f = await fixture(t);
  const created = createConnection(
    {
      name: "Remote GPU",
      host: "remote-gpu-1",
      user: "ubuntu",
      identityFile: f.identity,
      port: 2222,
      remotePort: 30142,
      enabled: true,
    },
    f.registry,
  );
  assert.equal(created.host, "remote-gpu-1");
  assert.equal(created.user, "ubuntu");
  assert.deepEqual(listConnections(f.registry), [created]);
  assert.equal((await stat(f.registry)).mode & 0o777, 0o600);

  const updated = updateConnection(created.id, { name: "Remote Box", enabled: false }, f.registry);
  assert.equal(updated?.name, "Remote Box");
  assert.equal(updated?.enabled, false);
  assert.equal(updated?.host, "remote-gpu-1");
  assert.equal(deleteConnection(created.id, f.registry)?.id, created.id);
  assert.deepEqual(listConnections(f.registry), []);
});

test("SSH tunnel argv is non-interactive, strict, and shell-free", async (t) => {
  const f = await fixture(t);
  const connection = createConnection(
    {
      name: "Remote Box",
      host: "remote-gpu-1",
      user: "ubuntu",
      identityFile: f.identity,
      port: 2222,
      remotePort: 30141,
      enabled: true,
    },
    f.registry,
  );
  assert.deepEqual(buildSshArgs(connection, 41000), [
    "-N",
    "-T",
    "-o",
    "ExitOnForwardFailure=no",
    "-o",
    "BatchMode=yes",
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    "ConnectTimeout=10",
    "-p",
    "2222",
    "-i",
    f.identity,
    "-L",
    "127.0.0.1:41000:127.0.0.1:30141",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=3",
    "ubuntu@remote-gpu-1",
  ]);
});

test("remote projects appear only after an explicit project link", async (t) => {
  const f = await fixture(t);
  const connection = createConnection({ name: "Home", host: "example-home-1" }, f.registry);
  const remoteRegistry = join(dirname(f.registry), "remote-projects.json");
  assert.deepEqual(listRemoteProjects(remoteRegistry), []);
  const linked = linkRemoteProject(
    {
      connectionId: connection.id,
      remoteProjectId: "123e4567-e89b-42d3-a456-426614174000",
      name: "my-pi",
      primaryRoot: "/home/example/Workspace/my-pi",
    },
    remoteRegistry,
    f.registry,
  );
  assert.equal(listRemoteProjects(remoteRegistry)[0]?.id, linked.id);
  assert.equal(
    unlinkRemoteProject(linked.id, remoteRegistry)?.remoteProjectId,
    linked.remoteProjectId,
  );
  assert.deepEqual(listRemoteProjects(remoteRegistry), []);
});

test("connection registry rejects option injection and invalid paths", async (t) => {
  const f = await fixture(t);
  assert.throws(
    () => createConnection({ name: "bad", host: "-oProxyCommand=evil" }, f.registry),
    /Invalid SSH host/,
  );
  assert.throws(
    () => createConnection({ name: "bad", host: "host name" }, f.registry),
    /Invalid SSH host/,
  );
  assert.throws(
    () => createConnection({ name: "bad", host: "server", port: 0 }, f.registry),
    /between 1 and 65535/,
  );
  assert.throws(
    () => createConnection({ name: "bad", host: "server", identityFile: "relative" }, f.registry),
    /absolute path/,
  );
});
