import "server-only";
import { Prisma, type Section } from "@prisma/client";
import { prisma } from "./db";
import { SHARED_SECTION_GROUP, canonicalSection, type SectionKey } from "@/lib/constants";

type Tx = Prisma.TransactionClient;

export interface CloneResult {
  id: string;
  name: string;
  wordCount: number;
}

// A whole book can be a few thousand words, so give the all-or-nothing copy plenty of time.
const TX_OPTIONS = { timeout: 120_000, maxWait: 10_000 };
const WORD_CHUNK = 500;

/** "Book 4" -> "Book 4 (copy)" -> "Book 4 (copy 2)" ... whichever isn't taken yet. */
function pickFreeName(taken: Set<string>, base: string) {
  if (!taken.has(base)) return base;
  let candidate = `${base} (copy)`;
  for (let n = 2; taken.has(candidate); n++) candidate = `${base} (copy ${n})`;
  return candidate;
}

async function cloneWordsTx(tx: Tx, sourceListId: string, targetListId: string): Promise<number> {
  const words = await tx.word.findMany({ where: { wordListId: sourceListId } });
  for (let i = 0; i < words.length; i += WORD_CHUNK) {
    await tx.word.createMany({
      data: words.slice(i, i + WORD_CHUNK).map((w) => ({
        wordListId: targetListId,
        word: w.word,
        meaning: w.meaning,
        pos: w.pos,
        synonyms: w.synonyms,
        antonyms: w.antonyms,
        sentenceTip: w.sentenceTip,
        emoji: w.emoji,
        pictogramId: w.pictogramId,
        category: w.category,
        difficulty: w.difficulty,
        forms: w.forms as Prisma.InputJsonValue,
        needsMotion: w.needsMotion,
        visualQuery: w.visualQuery,
        gifUrl: w.gifUrl,
        // timesWrong/srsInterval/srsDue stay at their defaults — a copy starts fresh for its learner
      })),
    });
  }
  return words.length;
}

export async function cloneListTx(tx: Tx, sourceListId: string, targetFolderId: string): Promise<CloneResult> {
  const source = await tx.wordList.findUniqueOrThrow({ where: { id: sourceListId } });
  const siblings = await tx.wordList.findMany({
    where: { folderId: targetFolderId },
    include: { _count: { select: { words: true } } },
  });
  const sameName = siblings.find((s) => s.name === source.name);

  // An empty list with the same name is a placeholder someone set up to receive these words — fill it.
  const target =
    sameName && sameName._count.words === 0
      ? sameName
      : await tx.wordList.create({
          data: {
            folderId: targetFolderId,
            name: pickFreeName(new Set(siblings.map((s) => s.name)), source.name),
            order: siblings.reduce((max, s) => Math.max(max, s.order), -1) + 1,
          },
        });

  const wordCount = await cloneWordsTx(tx, sourceListId, target.id);
  return { id: target.id, name: target.name, wordCount };
}

export async function cloneFolderTx(tx: Tx, sourceFolderId: string, targetLibraryId: string): Promise<CloneResult> {
  const source = await tx.folder.findUniqueOrThrow({
    where: { id: sourceFolderId },
    include: { wordLists: { orderBy: [{ order: "asc" }, { createdAt: "asc" }] } },
  });
  const siblings = await tx.folder.findMany({ where: { libraryId: targetLibraryId } });
  const sameName = siblings.find((s) => s.name === source.name);

  // Same idea as lists: an existing same-named folder with no words in it is an empty shell to fill.
  const reuse =
    sameName && (await tx.word.count({ where: { wordList: { folderId: sameName.id } } })) === 0 ? sameName : null;
  const target =
    reuse ??
    (await tx.folder.create({
      data: {
        libraryId: targetLibraryId,
        name: pickFreeName(new Set(siblings.map((s) => s.name)), source.name),
        order: siblings.reduce((max, s) => Math.max(max, s.order), -1) + 1,
      },
    }));

  let wordCount = 0;
  for (const list of source.wordLists) wordCount += (await cloneListTx(tx, list.id, target.id)).wordCount;
  return { id: target.id, name: target.name, wordCount };
}

export async function cloneLibraryTx(
  tx: Tx,
  sourceLibraryId: string,
  targetLearnerId: string,
  targetSection?: SectionKey
): Promise<CloneResult> {
  const source = await tx.library.findUniqueOrThrow({
    where: { id: sourceLibraryId },
    include: { folders: { orderBy: [{ order: "asc" }, { createdAt: "asc" }] } },
  });
  const section = canonicalSection((targetSection ?? source.section) as SectionKey) as Section;
  const sectionFilter = SHARED_SECTION_GROUP.includes(section as SectionKey)
    ? { in: SHARED_SECTION_GROUP as Section[] }
    : section;
  const siblings = await tx.library.findMany({ where: { learnerProfileId: targetLearnerId, section: sectionFilter } });
  const sameName = siblings.find((s) => s.name === source.name);

  const reuse =
    sameName &&
    (await tx.word.count({ where: { wordList: { folder: { libraryId: sameName.id } } } })) === 0
      ? sameName
      : null;
  const target =
    reuse ??
    (await tx.library.create({
      data: {
        learnerProfileId: targetLearnerId,
        section,
        name: pickFreeName(new Set(siblings.map((s) => s.name)), source.name),
        order: siblings.reduce((max, s) => Math.max(max, s.order), -1) + 1,
      },
    }));

  let wordCount = 0;
  for (const folder of source.folders) wordCount += (await cloneFolderTx(tx, folder.id, target.id)).wordCount;
  return { id: target.id, name: target.name, wordCount };
}

// Each public clone runs in one transaction, so a copy either lands completely or not at all —
// no more half-copied, empty lists if something goes wrong part-way.
export function cloneListInto(sourceListId: string, targetFolderId: string) {
  return prisma.$transaction((tx) => cloneListTx(tx, sourceListId, targetFolderId), TX_OPTIONS);
}

export function cloneFolderInto(sourceFolderId: string, targetLibraryId: string) {
  return prisma.$transaction((tx) => cloneFolderTx(tx, sourceFolderId, targetLibraryId), TX_OPTIONS);
}

export function cloneLibraryInto(sourceLibraryId: string, targetLearnerId: string, targetSection?: SectionKey) {
  return prisma.$transaction((tx) => cloneLibraryTx(tx, sourceLibraryId, targetLearnerId, targetSection), TX_OPTIONS);
}
