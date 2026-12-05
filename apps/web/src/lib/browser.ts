/** What leaves the page: navigation to a download link, a file saved; replaced in tests. */
export const browser = {
  open(url: string): void {
    window.location.assign(url);
  },
  /** Saves a file the page holds, under this name, through a temporary link. */
  save(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.rel = 'noopener';
    document.body.append(link);
    link.click();
    link.remove();
    // Released once the browser has taken the file.
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 60_000);
  },
};
