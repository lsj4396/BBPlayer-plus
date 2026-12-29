package expo.modules.orpheus.bilibili

import kotlinx.serialization.Serializable
import kotlin.math.abs

@Serializable
data class SongSearchPage(val result: List<SongVideo>? = null)

@Serializable
data class SongVideo(
    val bvid: String? = null,
    val title: String? = null,
    val author: String? = null,
    val duration: String? = null,
)

private val markup = Regex("<[^>]+>")
private val variants = listOf(
    "翻唱|翻弹|弹唱|翻奏|指弹|钢琴版|吉他版|教学|cover", "live|现场",
    "伴奏|纯音乐|消音|无人声|卡拉OK|KTV|instrumental", "加速|慢放|降调|升调|remix",
    "串烧|合集|教程|解说|reaction",
).map { Regex(it, RegexOption.IGNORE_CASE) }

private fun normalize(value: String) = value.lowercase().filter { it.isLetterOrDigit() }

// 同名歌曲按歌手和时长筛选，避免用搜索结果第一项直接替代原曲。
internal fun bestSongVideo(title: String, artists: List<String>, seconds: Int, videos: List<SongVideo>): String? {
    val song = normalize(title)
    if (song.isEmpty()) return null
    val singers = artists.map(::normalize).filter { it.isNotEmpty() }
    return videos.mapNotNull { video ->
        val id = video.bvid?.takeIf { it.matches(Regex("BV[a-zA-Z0-9]{10}")) } ?: return@mapNotNull null
        val raw = video.title.orEmpty().replace(markup, "")
        val text = normalize(raw)
        if (!text.contains(song)) return@mapNotNull null
        val author = normalize(video.author.orEmpty())
        if (singers.isNotEmpty() && singers.none { text.contains(it) || author.contains(it) }) return@mapNotNull null
        if (variants.any { it.containsMatchIn(raw) && !it.containsMatchIn(title) }) return@mapNotNull null
        val length = video.duration.orEmpty().split(":").fold(0) { sum, part ->
            sum * 60 + (part.toIntOrNull() ?: return@mapNotNull null)
        }
        val delta = if (seconds > 0) abs(length - seconds) else 0
        if (delta > 25) return@mapNotNull null
        val official = if ("官方" in raw || text.contains("official")) 12 else 0
        id to (official - delta)
    }.maxByOrNull { it.second }?.first
}
