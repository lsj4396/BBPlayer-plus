package expo.modules.orpheus.service

/** 只在播放线程访问。按 mediaId 记住实际播放顺序，不依赖会变化的队列下标。 */
internal class ShuffleHistory {
    private val played = ArrayDeque<String>()

    fun clear() = played.clear()

    fun record(id: String?) {
        if (id == null || played.lastOrNull() == id) return
        played.addLast(id)
    }

    // 预览上一首时不消费历史。回退后保留目标为栈顶，播放回调不会把退出的歌曲重新入栈。
    fun previous(current: String?, consume: Boolean, indexOf: (String) -> Int): Int {
        for (i in played.lastIndex downTo 0) {
            val id = played[i]
            if (id == current) continue
            val index = indexOf(id)
            if (index < 0) continue
            if (consume) while (played.lastIndex > i) played.removeLast()
            return index
        }
        return -1
    }
}
