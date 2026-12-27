import type { Response } from 'express';

/**
 * Sends a downloaded video, or the part of it that was asked for. The downloads are in folders whose
 * name begins with a dot (".anisync-downloads"), and Express says that what is in those does not exist.
 */
export function sendVideoFile(res: Response, filePath: string): void {
  res.sendFile(filePath, { dotfiles: 'allow' });
}
