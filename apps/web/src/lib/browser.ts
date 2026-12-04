/** Navigates to a download link; replaced in tests. */
export const browser = {
  open(url: string): void {
    window.location.assign(url);
  },
};
