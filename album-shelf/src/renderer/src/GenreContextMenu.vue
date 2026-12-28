<template>
  <Teleport to="body">
    <div
      v-if="visible"
      class="genre-menu-backdrop"
      @click="$emit('close')"
      @contextmenu.prevent="$emit('close')"
    ></div>
    <div
      v-if="visible"
      class="genre-menu"
      :style="{ left: x + 'px', top: y + 'px' }"
    >
      <div class="genre-menu-title" :title="genre">{{ genre }}</div>
      <button class="genre-menu-action" @click="$emit('open-musicbrainz')">
        <span class="genre-menu-icon">🌐</span>
        在 MusicBrainz 查看
      </button>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { watch, onUnmounted } from 'vue'

const props = defineProps<{
  visible: boolean
  genre: string
  x: number
  y: number
}>()

const emit = defineEmits<{
  close: []
  'open-musicbrainz': []
}>()

// Esc / 窗口滚动时关闭（不做锚定跟随，滚动即关闭，简单可靠）
function handleEscape(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    emit('close')
  }
}
function handleScroll() {
  emit('close')
}

watch(
  () => props.visible,
  (v) => {
    if (v) {
      document.addEventListener('keydown', handleEscape)
      window.addEventListener('scroll', handleScroll, true)
    } else {
      document.removeEventListener('keydown', handleEscape)
      window.removeEventListener('scroll', handleScroll, true)
    }
  }
)

onUnmounted(() => {
  document.removeEventListener('keydown', handleEscape)
  window.removeEventListener('scroll', handleScroll, true)
})
</script>

<style scoped>
.genre-menu-backdrop {
  position: fixed;
  inset: 0;
  z-index: 999;
  background: transparent;
}

.genre-menu {
  position: fixed;
  z-index: 1000;
  min-width: 180px;
  background: var(--bg-panel, #ffffff);
  border: 1px solid var(--border-color, #e0e0e0);
  border-radius: 8px;
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.18);
  padding: 6px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.genre-menu-title {
  padding: 6px 10px;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary, #666);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 240px;
  border-bottom: 1px solid var(--border-color, #eee);
  margin-bottom: 4px;
}

.genre-menu-action {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 10px;
  font-size: 13px;
  color: inherit;
  background: transparent;
  border: none;
  border-radius: 5px;
  cursor: pointer;
  text-align: left;
  width: 100%;
}

.genre-menu-action:hover {
  background: var(--hover-bg, rgba(0, 0, 0, 0.05));
}

.genre-menu-icon {
  width: 1em;
}
</style>
