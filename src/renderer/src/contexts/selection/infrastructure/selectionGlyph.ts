/**
 * 选区按钮字形彩蛋。
 * @author zhenghq
 */
import { bindSelectionGlyphEgg } from '../presentation/selectionGlyphEgg'
import { translateButton } from './selectionDom'

/** 选区按钮字形彩蛋复位入口。 */
export const resetSelectionGlyphEgg = bindSelectionGlyphEgg(translateButton)
