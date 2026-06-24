export type JawViewPreset =
  | 'front'
  | 'left'
  | 'right'
  | 'back'
  | 'left-posterior'
  | 'right-posterior'
  | 'top'
  | 'bottom'

export type JawViewButton = [JawViewPreset, string, string, string]

export const JAW_VIEW_BUTTONS: JawViewButton[] = [
  ['left',             'M34 44 V40 C34 36 31 32 27 30 L24 28 C21 26 19 23 19 19 V15 C19 12 20 10 23 9 L27 7 C30 6 31 3 31 1', 'M38 44 V40 C38 36 41 32 45 30 L47 28 C50 26 52 23 52 18 V14', '左侧面'],
  ['front',            'M42 48 H14 C10 48 8 46 8 42 V34 C8 31 10 28 12 27 L16 25 C19 24 20 21 20 18 V12 C20 10 21 8 23 7', 'M42 48 H14 M40 12 C40 15 38 18 36 19 L32 21 C29 22 28 25 28 28 V33', '正面'],
  ['right',            'M14 44 V40 C14 36 17 32 21 30 L24 28 C27 26 29 23 29 19 V15 C29 12 28 10 25 9 L21 7 C18 6 17 3 17 1', 'M10 44 V40 C10 36 7 32 3 30 L1 28', '右侧面'],
  ['left-posterior',   'M36 46 L35 43 C35 40 32 37 29 35 L25 33 C22 31 20 28 20 24 V19 C20 17 19 15 17 13 C20 12 22 9 22 6', 'M36 46 L37 43 C37 40 35 37 32 35 L29 33 C26 31 24 28 24 24 V20', '左后斜位'],
  ['back',             'M28 47 H20 C18 47 16 45 16 43 L18 40 C19 38 19 36 17 34 L14 31 C16 30 18 28 18 25 L20 21 C21 19 23 18 25 18 H31 C33 18 35 19 36 21 L38 25 C38 28 40 30 42 31 L39 34 C37 36 37 38 38 40 L40 43 C40 45 38 47 36 47 Z', '', '后面'],
  ['right-posterior',  'M12 46 L13 43 C13 40 16 37 19 35 L23 33 C26 31 28 28 28 24 V19 C28 17 29 15 31 13 C28 12 26 9 26 6', 'M12 46 L11 43 C11 40 13 37 16 35 L19 33 C22 31 24 28 24 24 V20', '右后斜位'],
  ['top',              'M28 44H20c-2 0-4-1-5-3l-2-4c-1-2-3-3-5-3l2-2c2-1 3-3 3-6l1-3c1-2 3-3 5-3h6c2 0 4 1 5 3l2 3c1 3 3 5 5 6l2 2c-2 0-4 1-5 3l-2 4c-1 2-3 3-5 3z', '', '顶部'],
  ['bottom',           'M28 34H20c-2 0-4-2-4-4l2-3c1-2 1-4-1-5l-2-2c2-1 4-3 4-6l2-4c1-2 3-3 5-3h6c2 0 4 1 5 3l2 4c1 3 3 5 5 6l-2 2c-2 1-2 3-1 5l2 3c0 2-2 4-4 4z', '', '底部'],
]

export const CORNERSTONE_JAW_CAMERAS: Record<
  JawViewPreset,
  { viewPlaneNormal: [number, number, number]; viewUp: [number, number, number] }
> = {
  front: { viewPlaneNormal: [0, -1, 0], viewUp: [0, 0, 1] },
  left: { viewPlaneNormal: [1, 0, 0], viewUp: [0, 0, 1] },
  right: { viewPlaneNormal: [-1, 0, 0], viewUp: [0, 0, 1] },
  back: { viewPlaneNormal: [0, 1, 0], viewUp: [0, 0, 1] },
  'left-posterior': { viewPlaneNormal: [Math.SQRT1_2, Math.SQRT1_2, 0], viewUp: [0, 0, 1] },
  'right-posterior': { viewPlaneNormal: [-Math.SQRT1_2, Math.SQRT1_2, 0], viewUp: [0, 0, 1] },
  top: { viewPlaneNormal: [0, 0, 1], viewUp: [0, 1, 0] },
  bottom: { viewPlaneNormal: [0, 0, -1], viewUp: [0, -1, 0] },
}
