import {
	type ArtistRole,
	type DatabaseClient,
	type Lyrics,
	type Song,
	type SongExternalLink,
	Temporal,
	lyrics,
	song,
	songExternalLink,
} from "@cvsa/db";
import { and, eq, isNull } from "drizzle-orm";
import type { ICatalogCache } from "../cache";
import type { ArtistInDetails, SingerInDetails, SongDetails, SongId } from "./songTypes";

type InstantValue = Temporal.Instant | string;
type NullableInstantValue = Temporal.Instant | string | null;

type CachedTimestamps<T> = Omit<T, "createdAt" | "updatedAt" | "deletedAt"> & {
	createdAt: InstantValue;
	updatedAt: InstantValue;
	deletedAt: NullableInstantValue;
};

type CachedArtistRole = CachedTimestamps<ArtistRole>;
type CachedSingerInDetails = CachedTimestamps<SingerInDetails>;
type CachedArtistInDetails = Omit<CachedTimestamps<ArtistInDetails>, "role"> & {
	role: CachedArtistRole;
};
type CachedLyrics = CachedTimestamps<Lyrics>;
type CachedSongExternalLink = CachedTimestamps<SongExternalLink>;

type CachedSongDetails = Omit<
	CachedTimestamps<SongDetails>,
	"bilibiliAid" | "publishedAt" | "singers" | "artists" | "lyrics" | "externalLinks"
> & {
	bilibiliAid: bigint | string | number | null;
	publishedAt: NullableInstantValue;
	singers: readonly CachedSingerInDetails[];
	artists: readonly CachedArtistInDetails[];
	lyrics: readonly CachedLyrics[];
	externalLinks: readonly CachedSongExternalLink[];
};

function reviveInstant(value: InstantValue): Temporal.Instant {
	return value instanceof Temporal.Instant ? value : Temporal.Instant.from(value);
}

function reviveNullableInstant(value: NullableInstantValue): Temporal.Instant | null {
	if (value === null || value === undefined) return null;
	return reviveInstant(value);
}

function reviveNullableBigInt(value: bigint | string | number | null | undefined): bigint | null {
	if (value === null || value === undefined) return null;
	return typeof value === "bigint" ? value : BigInt(value);
}

function serializeSongDetailsForCache(details: SongDetails): CachedSongDetails {
	return {
		...details,
		bilibiliAid: details.bilibiliAid === null ? null : details.bilibiliAid.toString(),
		publishedAt: details.publishedAt ? details.publishedAt.toString() : null,
		createdAt: details.createdAt.toString(),
		updatedAt: details.updatedAt.toString(),
		deletedAt: details.deletedAt ? details.deletedAt.toString() : null,
		singers: details.singers.map((item) => ({
			...item,
			createdAt: item.createdAt.toString(),
			updatedAt: item.updatedAt.toString(),
			deletedAt: item.deletedAt ? item.deletedAt.toString() : null,
		})),
		artists: details.artists.map((item) => ({
			...item,
			createdAt: item.createdAt.toString(),
			updatedAt: item.updatedAt.toString(),
			deletedAt: item.deletedAt ? item.deletedAt.toString() : null,
			role: {
				...item.role,
				createdAt: item.role.createdAt.toString(),
				updatedAt: item.role.updatedAt.toString(),
				deletedAt: item.role.deletedAt ? item.role.deletedAt.toString() : null,
			},
		})),
		lyrics: details.lyrics.map((item) => ({
			...item,
			createdAt: item.createdAt.toString(),
			updatedAt: item.updatedAt.toString(),
			deletedAt: item.deletedAt ? item.deletedAt.toString() : null,
		})),
		externalLinks: details.externalLinks.map((item) => ({
			...item,
			createdAt: item.createdAt.toString(),
			updatedAt: item.updatedAt.toString(),
			deletedAt: item.deletedAt ? item.deletedAt.toString() : null,
		})),
	};
}

function hydrateSongDetailsFromCache(cached: CachedSongDetails): SongDetails {
	return {
		...cached,
		bilibiliAid: reviveNullableBigInt(cached.bilibiliAid),
		publishedAt: reviveNullableInstant(cached.publishedAt),
		createdAt: reviveInstant(cached.createdAt),
		updatedAt: reviveInstant(cached.updatedAt),
		deletedAt: reviveNullableInstant(cached.deletedAt),
		singers: cached.singers.map((item) => ({
			...item,
			createdAt: reviveInstant(item.createdAt),
			updatedAt: reviveInstant(item.updatedAt),
			deletedAt: reviveNullableInstant(item.deletedAt),
		})),
		artists: cached.artists.map((item) => ({
			...item,
			createdAt: reviveInstant(item.createdAt),
			updatedAt: reviveInstant(item.updatedAt),
			deletedAt: reviveNullableInstant(item.deletedAt),
			role: {
				...item.role,
				createdAt: reviveInstant(item.role.createdAt),
				updatedAt: reviveInstant(item.role.updatedAt),
				deletedAt: reviveNullableInstant(item.role.deletedAt),
			},
		})),
		lyrics: cached.lyrics.map((item) => ({
			...item,
			createdAt: reviveInstant(item.createdAt),
			updatedAt: reviveInstant(item.updatedAt),
			deletedAt: reviveNullableInstant(item.deletedAt),
		})),
		externalLinks: cached.externalLinks.map((item) => ({
			...item,
			createdAt: reviveInstant(item.createdAt),
			updatedAt: reviveInstant(item.updatedAt),
			deletedAt: reviveNullableInstant(item.deletedAt),
		})),
	};
}

export class SongReader {
	constructor(
		private readonly db: DatabaseClient,
		private readonly cache?: ICatalogCache
	) {}

	async getDetails(id: SongId): Promise<SongDetails | null> {
		const cacheKey = `catalog:song:${id}:details`;
		if (this.cache) {
			const cached = await this.cache.get<CachedSongDetails>(cacheKey);
			if (cached) {
				try {
					return hydrateSongDetailsFromCache(cached);
				} catch (err) {
					this.cache.logWarn?.("Corrupt song details cache entry evicted", {
						key: cacheKey,
						error: err instanceof Error ? err.message : String(err),
					});
					await this.cache.delete(cacheKey);
				}
			}
		}

		const data = await this.db.query.song.findFirst({
			where: {
				id,
				deletedAt: { isNull: true },
			},
			with: {
				performances: {
					where: { deletedAt: { isNull: true } },
					with: {
						singer: { where: { deletedAt: { isNull: true } } },
						svsEngine: { where: { deletedAt: { isNull: true } } },
						svsEngineVersion: { where: { deletedAt: { isNull: true } } },
					},
				},
				creations: {
					where: { deletedAt: { isNull: true } },
					with: {
						artist: { where: { deletedAt: { isNull: true } } },
						role: { where: { deletedAt: { isNull: true } } },
					},
				},
				lyrics: {
					where: { deletedAt: { isNull: true } },
				},
				externalLinks: {
					where: { deletedAt: { isNull: true } },
				},
			},
		});

		if (!data) {
			return null;
		}

		const { performances, creations, lyrics: lyricRows, externalLinks, ...songFields } = data;

		const details: SongDetails = {
			...songFields,
			singers: performances.flatMap((item) => {
				if (item.deletedAt !== null && item.deletedAt !== undefined) return [];
				if (
					!item.singer ||
					(item.singer.deletedAt !== null && item.singer.deletedAt !== undefined)
				) {
					return [];
				}
				const activeEngine =
					item.svsEngine &&
					(item.svsEngine.deletedAt === null || item.svsEngine.deletedAt === undefined)
						? item.svsEngine
						: null;
				const activeEngineVersion =
					item.svsEngineVersion &&
					(item.svsEngineVersion.deletedAt === null ||
						item.svsEngineVersion.deletedAt === undefined)
						? item.svsEngineVersion
						: null;
				const engineName = activeEngine?.name ?? "";
				const engineVersion = activeEngineVersion?.versionString ?? "";
				const engine = !engineName
					? null
					: !engineVersion
						? engineName
						: `${engineName} ${engineVersion}`;
				return [
					{
						...item.singer,
						engine,
					},
				];
			}),
			artists: creations.flatMap((item) => {
				if (item.deletedAt !== null && item.deletedAt !== undefined) return [];
				if (
					!item.artist ||
					(item.artist.deletedAt !== null && item.artist.deletedAt !== undefined)
				) {
					return [];
				}
				if (
					!item.role ||
					(item.role.deletedAt !== null && item.role.deletedAt !== undefined)
				) {
					return [];
				}
				return [{ ...item.artist, role: item.role }];
			}),
			lyrics: lyricRows.filter(
				(item) => item.deletedAt === null || item.deletedAt === undefined
			),
			externalLinks: externalLinks.filter(
				(item) => item.deletedAt === null || item.deletedAt === undefined
			),
		};

		if (this.cache) {
			await this.cache.set(cacheKey, serializeSongDetailsForCache(details), 3600);
		}

		return details;
	}

	async getById(id: SongId): Promise<Song | null> {
		const [row] = await this.db
			.select()
			.from(song)
			.where(and(eq(song.id, id), isNull(song.deletedAt)))
			.limit(1);
		return row ?? null;
	}

	async listLyrics(songId: SongId): Promise<Lyrics[]> {
		return this.db
			.select()
			.from(lyrics)
			.where(and(eq(lyrics.songId, songId), isNull(lyrics.deletedAt)));
	}

	async getLyricById(songId: SongId, lyricId: number): Promise<Lyrics | null> {
		const [row] = await this.db
			.select()
			.from(lyrics)
			.where(and(eq(lyrics.id, lyricId), eq(lyrics.songId, songId), isNull(lyrics.deletedAt)))
			.limit(1);
		return row ?? null;
	}

	async getExternalLinkById(songId: SongId, linkId: number): Promise<SongExternalLink | null> {
		const [row] = await this.db
			.select()
			.from(songExternalLink)
			.where(
				and(
					eq(songExternalLink.id, linkId),
					eq(songExternalLink.songId, songId),
					isNull(songExternalLink.deletedAt)
				)
			)
			.limit(1);
		return row ?? null;
	}
}
