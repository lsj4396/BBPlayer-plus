const normalize = (s: string) =>
	s?.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()

export function sameSongTitle(a: string, b: string) {
	const title = normalize(a)

	return Boolean(title) && title === normalize(b)
}
