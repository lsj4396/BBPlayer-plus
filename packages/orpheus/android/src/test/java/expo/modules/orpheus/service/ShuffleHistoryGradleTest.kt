package expo.modules.orpheus.service

import org.junit.Test

// 复用可独立执行的 Kotlin 回归用例，让 Gradle 也能发现和执行它。
class ShuffleHistoryGradleTest {
    @Test
    fun previousFollowsPlaybackHistory() = main()
}
