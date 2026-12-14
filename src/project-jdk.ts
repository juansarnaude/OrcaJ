import { access, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const JAVA = process.platform === 'win32' ? 'java.exe' : 'java';

/** `1.8` and `8` are the same release. Returns undefined for anything that is not a plain version. */
export function normalizeJavaVersion(value: string | undefined): number | undefined {
  const match = value?.trim().match(/^(?:1\.)?(\d{1,2})$/);
  return match ? Number(match[1]) : undefined;
}

/** The Java release a Maven `pom.xml` asks for (`maven.compiler.release/source`, `java.version`, compiler plugin settings). */
export function javaVersionFromPom(pom: string): number | undefined {
  const clean = pom.replace(/<!--[\s\S]*?-->/g, '');
  const tag = (name: string) => clean.match(new RegExp(`<${name.replace(/\./g, '\\.')}>\\s*([^<\\s]+)\\s*</${name.replace(/\./g, '\\.')}>`))?.[1];
  const resolve = (value: string | undefined): string | undefined => value?.replace(/^\$\{([^}]+)\}$/, (_all, key: string) => tag(key) ?? '');
  for (const name of ['maven.compiler.release', 'java.version', 'maven.compiler.source', 'maven.compiler.target', 'release', 'source', 'target']) {
    const version = normalizeJavaVersion(resolve(tag(name)));
    if (version) return version;
  }
  return undefined;
}

/** The same for a Gradle build script (`sourceCompatibility`, `JavaVersion.VERSION_17`, `JavaLanguageVersion.of(17)`). */
export function javaVersionFromGradle(script: string): number | undefined {
  const clean = script.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const patterns = [/JavaLanguageVersion\.of\(\s*(\d+)\s*\)/, /JavaVersion\.VERSION_(\d+(?:_\d+)?)/, /(?:source|target)Compatibility\s*=?\s*['"]?(\d+(?:\.\d+)?)['"]?/, /jvmTarget\s*=\s*['"](\d+(?:\.\d+)?)['"]/];
  for (const pattern of patterns) {
    const version = normalizeJavaVersion(clean.match(pattern)?.[1]?.replace('_', '.'));
    if (version) return version;
  }
  return undefined;
}

export async function projectJavaVersion(root: string): Promise<number | undefined> {
  const pom = await readFile(path.join(root, 'pom.xml'), 'utf8').catch(() => '');
  const fromPom = pom && javaVersionFromPom(pom);
  if (fromPom) return fromPom;
  for (const name of ['build.gradle', 'build.gradle.kts']) {
    const script = await readFile(path.join(root, name), 'utf8').catch(() => '');
    const version = script && javaVersionFromGradle(script);
    if (version) return version;
  }
  return undefined;
}

/** Folders that usually hold several JDKs, one per subfolder. */
export function jdkParents(env: NodeJS.ProcessEnv = process.env, home = os.homedir(), platform = process.platform): string[] {
  const parents = [path.join(home, '.jdks'), path.join(home, '.sdkman', 'candidates', 'java'), path.join(home, '.gradle', 'jdks')];
  if (platform === 'win32') {
    for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], 'C:\\Program Files'].filter(Boolean) as string[]) {
      for (const vendor of ['Java', 'Eclipse Adoptium', 'Microsoft', 'Zulu', 'Amazon Corretto', 'BellSoft', 'Semeru', 'AdoptOpenJDK']) parents.push(path.join(base, vendor));
    }
  } else if (platform === 'darwin') parents.push('/Library/Java/JavaVirtualMachines');
  else parents.push('/usr/lib/jvm', '/usr/java', '/opt/java');
  return [...new Set(parents)];
}

async function majorOf(home: string): Promise<number | undefined> {
  const release = await readFile(path.join(home, 'release'), 'utf8').catch(() => '');
  return normalizeJavaVersion(release.match(/JAVA_VERSION="([^"]+)"/)?.[1]?.replace(/^(1\.\d+|\d+).*$/, '$1'));
}

/** Every JDK found in the usual places, with its major version. Read-only: nothing is run. */
export async function installedJdks(parents = jdkParents(), extra: (string | undefined)[] = [process.env.JAVA_HOME]): Promise<{ home: string; major: number }[]> {
  const homes = extra.filter(Boolean) as string[];
  for (const parent of parents) {
    for (const entry of await readdir(parent).catch(() => [] as string[])) {
      homes.push(path.join(parent, entry), path.join(parent, entry, 'Contents', 'Home'));
    }
  }
  const found: { home: string; major: number }[] = [];
  for (const home of new Set(homes)) {
    const major = await majorOf(home);
    const hasJava = await access(path.join(home, 'bin', JAVA)).then(() => true, () => false);
    if (major && hasJava) found.push({ home, major });
  }
  return found;
}

/** The runtime name JDT LS expects: `JavaSE-1.8` for Java 8, `JavaSE-17` for the rest. */
export function runtimeName(major: number): string { return major === 8 ? 'JavaSE-1.8' : `JavaSE-${major}`; }

/** The installed JDK matching what the project's build asks for, or undefined (JDT LS then keeps its own default). */
export async function detectProjectJdk(root: string, jdks?: { home: string; major: number }[]): Promise<{ home: string; major: number } | undefined> {
  const wanted = await projectJavaVersion(root);
  if (!wanted) return undefined;
  return (jdks ?? await installedJdks()).find((jdk) => jdk.major === wanted);
}
