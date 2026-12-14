import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { detectProjectJdk, installedJdks, javaVersionFromGradle, javaVersionFromPom, normalizeJavaVersion, runtimeName } from './project-jdk';

test('versions are normalized', () => {
  assert.equal(normalizeJavaVersion('1.8'), 8);
  assert.equal(normalizeJavaVersion('17'), 17);
  assert.equal(normalizeJavaVersion('${x}'), undefined);
  assert.equal(runtimeName(8), 'JavaSE-1.8');
  assert.equal(runtimeName(21), 'JavaSE-21');
});

test('pom: release wins, properties are resolved, comments are ignored', () => {
  assert.equal(javaVersionFromPom('<project><properties><java.version>11</java.version></properties></project>'), 11);
  assert.equal(javaVersionFromPom('<properties><maven.compiler.source>1.8</maven.compiler.source></properties>'), 8);
  assert.equal(javaVersionFromPom('<properties><maven.compiler.release>${jdk}</maven.compiler.release><jdk>17</jdk></properties>'), 17);
  assert.equal(javaVersionFromPom('<!-- <java.version>8</java.version> --><properties><java.version>21</java.version></properties>'), 21);
  assert.equal(javaVersionFromPom('<project/>'), undefined);
});

test('gradle: the common ways to say it', () => {
  assert.equal(javaVersionFromGradle("sourceCompatibility = '1.8'"), 8);
  assert.equal(javaVersionFromGradle('java { toolchain { languageVersion = JavaLanguageVersion.of(17) } }'), 17);
  assert.equal(javaVersionFromGradle('sourceCompatibility = JavaVersion.VERSION_11'), 11);
  assert.equal(javaVersionFromGradle('// sourceCompatibility = 8\n'), undefined);
});

test('finds the installed JDK that matches the project', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'orcaj-jdk-'));
  try {
    const exe = process.platform === 'win32' ? 'java.exe' : 'java';
    for (const [name, version] of [['jdk-8', '1.8.0_402'], ['jdk-17', '17.0.9']]) {
      await mkdir(path.join(dir, 'jdks', name, 'bin'), { recursive: true });
      await writeFile(path.join(dir, 'jdks', name, 'bin', exe), '');
      await writeFile(path.join(dir, 'jdks', name, 'release'), `JAVA_VERSION="${version}"\n`);
    }
    await mkdir(path.join(dir, 'not-a-jdk', 'x'), { recursive: true });
    const jdks = await installedJdks([path.join(dir, 'jdks'), path.join(dir, 'not-a-jdk')], []);
    assert.deepEqual(jdks.map((jdk) => jdk.major).sort((a, b) => a - b), [8, 17]);
    await mkdir(path.join(dir, 'project'));
    await writeFile(path.join(dir, 'project', 'pom.xml'), '<properties><java.version>1.8</java.version></properties>');
    assert.equal((await detectProjectJdk(path.join(dir, 'project'), jdks))?.major, 8);
    await writeFile(path.join(dir, 'project', 'pom.xml'), '<properties><java.version>11</java.version></properties>');
    assert.equal(await detectProjectJdk(path.join(dir, 'project'), jdks), undefined);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
