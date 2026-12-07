/**
 * Карантин файла по жалобе правообладателя (слайс EK).
 *
 * Скрытия в разметке правообладателю не хватает: прямой адрес файла знают те, кто его
 * уже видел, а отдаёт файл nginx, который о базе не знает. Поэтому файл **переезжает**
 * из корня выдачи в приватный каталог и возвращается оттуда, если жалоба не
 * подтвердилась.
 *
 * **При переносе на другую машину каталог надо воссоздать** — как `trientes-uploads` и
 * прочие приватные корни.
 */
import { mkdir, rename, stat } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";

export function quarantineRoot(): string {
  return process.env.MEDIA_QUARANTINE_ROOT ?? "/var/www/trientes-private/quarantine";
}

const ROOTS: { prefix: string; root: () => string }[] = [
  {
    prefix: "/uploads/products/",
    root: () => process.env.PRODUCT_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "products"),
  },
  {
    prefix: "/uploads/ads/",
    root: () => process.env.AD_MEDIA_ROOT ?? join(process.cwd(), "public", "uploads", "ads"),
  },
  {
    prefix: "/course-media/",
    root: () => process.env.COURSE_MEDIA_ROOT ?? "/var/www/trientes-course-media",
  },
];

/**
 * Путь выдачи → файл на диске. Проверка «внутри корня» обязательна (приём AO): имя
 * придумываем мы, но путь приходит строкой от человека.
 */
export function mediaFilePath(path: string): string | null {
  const hit = ROOTS.find((r) => path.startsWith(r.prefix));
  if (!hit) return null;
  const rest = path.slice(hit.prefix.length);
  if (!rest || rest.includes("..")) return null;
  const root = resolve(hit.root());
  const file = resolve(join(root, rest));
  if (file !== root && !file.startsWith(root + sep)) return null;
  return file;
}

/**
 * Файл уезжает в карантин. Нет файла — это **не сбой**: ссылку могли убрать руками, а
 * жалоба всё равно должна быть принята (возвращаем `null`, и в жалобе так и записано).
 */
export async function quarantineFile(path: string, claimId: string): Promise<string | null> {
  const file = mediaFilePath(path);
  if (!file) return null;
  try {
    await stat(file);
  } catch {
    return null;
  }
  const dir = join(quarantineRoot(), claimId);
  const target = join(dir, basename(file));
  try {
    await mkdir(dir, { recursive: true });
    await rename(file, target);
    return target;
  } catch (err) {
    console.error("media quarantine failed", { path, claimId, err });
    return null;
  }
}

/** Возврат файла на место. Занятое место не затираем: там уже лежит чей-то файл. */
export async function restoreQuarantinedFile(path: string, quarantinePath: string): Promise<boolean> {
  const file = mediaFilePath(path);
  if (!file) return false;
  const root = resolve(quarantineRoot());
  const from = resolve(quarantinePath);
  if (!from.startsWith(root + sep)) return false;
  try {
    await stat(file);
    // Файл на месте есть — значит его вернули (или перезаписали) без нас.
    return true;
  } catch {
    // Так и должно быть: место свободно.
  }
  try {
    await stat(from);
  } catch {
    return false;
  }
  try {
    await rename(from, file);
    return true;
  } catch (err) {
    console.error("media restore failed", { path, quarantinePath, err });
    return false;
  }
}
