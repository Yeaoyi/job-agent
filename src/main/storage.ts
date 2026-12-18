import { app } from 'electron'
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

type StoredLocation = { version: 1; directory: string }

let activeDirectory = ''

export function defaultDataDirectory(): string {
  return app.getPath('userData')
}

export function dataDirectory(): string {
  return activeDirectory || defaultDataDirectory()
}

function locationConfigPath(): string {
  return join(defaultDataDirectory(), 'data-location-v1.json')
}

function isNestedPath(parent: string, child: string): boolean {
  const result = relative(resolve(parent), resolve(child))
  return Boolean(result) && !result.startsWith('..') && !isAbsolute(result)
}

export function validateDataDirectory(value: string): string {
  if (!value.trim()) throw new Error('数据目录不能为空。')
  const directory = normalize(resolve(value.trim()))
  if (!directory || !isAbsolute(directory)) throw new Error('数据目录路径无效。')
  if (isNestedPath(directory, defaultDataDirectory()))
    throw new Error('数据目录不能包含应用默认数据目录。')
  return directory
}

export async function initializeDataDirectory(): Promise<string> {
  const fallback = defaultDataDirectory()
  activeDirectory = fallback
  try {
    const parsed = JSON.parse(
      await readFile(locationConfigPath(), 'utf8')
    ) as Partial<StoredLocation>
    if (parsed.version !== 1 || typeof parsed.directory !== 'string') return fallback
    const selected = validateDataDirectory(parsed.directory)
    const info = await stat(selected)
    if (!info.isDirectory()) return fallback
    activeDirectory = selected
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') activeDirectory = fallback
  }
  return activeDirectory
}

export async function persistDataDirectory(directory: string): Promise<string> {
  const selected = validateDataDirectory(directory)
  await mkdir(selected, { recursive: true })
  const configPath = locationConfigPath()
  await mkdir(defaultDataDirectory(), { recursive: true })
  const temporary = `${configPath}.${randomUUID()}.tmp`
  const config: StoredLocation = { version: 1, directory: selected }
  await writeFile(temporary, JSON.stringify(config, null, 2), { flag: 'wx' })
  await rename(temporary, configPath)
  activeDirectory = selected
  return selected
}

export function isSameOrNestedPath(parent: string, child: string): boolean {
  return resolve(parent) === resolve(child) || isNestedPath(parent, child)
}
