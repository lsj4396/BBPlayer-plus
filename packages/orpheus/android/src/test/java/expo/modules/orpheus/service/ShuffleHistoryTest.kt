package expo.modules.orpheus.service

// 纯 Kotlin 测试，可独立运行，不需要 Android 设备或 Media3 实例。
fun main() {
    val history = ShuffleHistory()
    val queue = mutableListOf("A", "B", "C")
    fun previous(id: String, consume: Boolean = true) =
        queue.getOrNull(history.previous(id, consume, queue::indexOf))

    listOf("A", "C", "C", "B").forEach(history::record)
    check(previous("B", false) == "C")
    check(previous("B") == "C")
    history.record("C")
    check(previous("C") == "A")
    history.record("A")
    check(previous("A") == null)
    listOf("B", "C", "A").forEach(history::record)
    queue.remove("C")
    queue.reverse()
    check(previous("A") == "B")
    check(previous("B") == "A")
    history.clear()
    check(previous("A") == null)
    println("ShuffleHistory OK")
}
