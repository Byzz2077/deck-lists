import { SIZE } from "../shared/draw.ts";

/** Pictures are saved with the button, so they are made as small as they are shown. */
export async function embed(file: File): Promise<string> {
	const url = URL.createObjectURL(file);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		const canvas = Object.assign(document.createElement("canvas"), { width: SIZE * 2, height: SIZE * 2 });
		const scale = Math.max(canvas.width / (image.naturalWidth || 1), canvas.height / (image.naturalHeight || 1));
		const [width, height] = [image.naturalWidth * scale, image.naturalHeight * scale];
		const context = canvas.getContext("2d")!;
		context.imageSmoothingQuality = "high";
		context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
		return canvas.toDataURL("image/png");
	} finally {
		URL.revokeObjectURL(url);
	}
}
