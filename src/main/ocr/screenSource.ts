import { desktopCapturer, screen } from 'electron';
import type { OcrSettings } from '../../shared/settings';

// Region coordinates, when supplied, are pixels relative to the selected display.
export type ScreenRegion = { x: number; y: number; width: number; height: number };
export interface ScreenSource {
  grab(region?: ScreenRegion): Promise<Buffer>;
}

export class DesktopScreenSource implements ScreenSource {
  constructor(private readonly displayTarget: OcrSettings['display']) {}

  async grab(region?: ScreenRegion): Promise<Buffer> {
    const display = this.displayTarget === 'cursor'
      ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
      : screen.getPrimaryDisplay();
    const size = {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    };
    const sources = await desktopCapturer.getSources({
      types: ['screen'], thumbnailSize: size, fetchWindowIcons: false,
    }).catch(() => { throw new Error('Screen capture failed. Check Windows screen capture permissions.'); });
    const source = sources.find((entry) => entry.display_id === String(display.id))
      ?? (sources.length === 1 && screen.getAllDisplays().length === 1 ? sources[0] : undefined);
    if (!source || source.thumbnail.isEmpty()) throw new Error('No capture was available for the selected display.');
    let image = source.thumbnail;
    // Electron may return a thumbnail at a different size than requested.
    const actual = image.getSize();
    if (actual.width !== size.width || actual.height !== size.height) image = image.resize(size);
    if (region) {
      if (region.x < 0 || region.y < 0 || region.width < 1 || region.height < 1
        || region.x + region.width > size.width || region.y + region.height > size.height) {
        throw new Error('The requested capture region is outside the display.');
      }
      image = image.crop(region);
    }
    const png = image.toPNG();
    if (!png.length) throw new Error('The screen capture was empty.');
    return png;
  }
}
