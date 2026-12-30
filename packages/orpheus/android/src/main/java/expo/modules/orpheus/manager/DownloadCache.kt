package expo.modules.orpheus.manager

import android.content.Context
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.cache.NoOpCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import expo.modules.orpheus.model.PlaybackCacheStats
import java.io.File

@UnstableApi
object DownloadCache {
    private const val STABLE_CACHE_DIR = "media_download"
    private const val LRU_CACHE_DIR = "media_cache_lru"

    /** 在线播放 LRU 缓存上限，需与 `expo.modules.bbplayernative.AppStorage` 保持一致。 */
    const val LRU_CACHE_MAX_BYTES = 2L * 1024 * 1024 * 1024

    private var activeMax = LRU_CACHE_MAX_BYTES

    fun configure(context: Context, megabytes: Int, days: Int) {
        require(megabytes in 64..16384 && days in 0..36500)
        val bytes = megabytes * 1024L * 1024L
        context.getSharedPreferences("bb_cache", Context.MODE_PRIVATE).edit().putLong("maxBytes", bytes).apply()
        val cache = getLruCache(context)
        val cutoff = System.currentTimeMillis() - days * 86400000L
        // 只操作在线播放缓存，离线下载和封面始终保留。
        cache.keys.flatMap { cache.getCachedSpans(it) }.sortedBy { it.lastTouchTimestamp }.forEach {
            if (cache.cacheSpace > bytes || (days > 0 && it.lastTouchTimestamp in 1L until cutoff)) {
                cache.removeSpan(it)
            }
        }
    }

    private var stableCache: SimpleCache? = null
    private var lruCache: SimpleCache? = null

    @Synchronized
    fun getStableCache(context: Context): SimpleCache {
        if (stableCache == null) {
            val cacheDir = File(context.filesDir, STABLE_CACHE_DIR)
            val evictor = NoOpCacheEvictor()
            val databaseProvider = StandaloneDatabaseProvider(context)
            stableCache = SimpleCache(cacheDir, evictor, databaseProvider)
        }
        return stableCache!!
    }

    @Synchronized
    fun getLruCache(context: Context): SimpleCache {
        if (lruCache == null) {
            val cacheDir = File(context.cacheDir, LRU_CACHE_DIR)
            activeMax = context.getSharedPreferences("bb_cache", Context.MODE_PRIVATE).getLong("maxBytes", LRU_CACHE_MAX_BYTES)
            val evictor = PlaybackCacheMetrics.trackingEvictor(activeMax)
            val databaseProvider = StandaloneDatabaseProvider(context)
            lruCache = SimpleCache(cacheDir, evictor, databaseProvider)
        }
        return lruCache!!
    }

    @Synchronized
    fun getStats(context: Context): PlaybackCacheStats =
        PlaybackCacheMetrics.snapshot(getLruCache(context), activeMax)

    /**
     * 清空 Media3 在线播放 LRU 缓存。
     *
     * 只处理 orpheus 自己持有的缓存；`cacheDir` 中的其他缓存由 `@bbplayer/native` 负责清理。
     */
    @Synchronized
    fun clearLruCache(context: Context) {
        val mediaCache = getLruCache(context)
        mediaCache.keys.toList().forEach(mediaCache::removeResource)
        PlaybackCacheMetrics.reset()
    }
}
