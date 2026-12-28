// Imported images kept in the ComfyUI profile. Keep DOM code in image_import.js and import_gallery.js.
import { metadataObject } from "./image_metadata.js";
import { readReply } from "../shared/requests.js";

const address = "/promptenvy/image-archive";

export async function archiveImage(api, file, fields, documents, choices) {
    const upload = new FormData();
    upload.append("image", file);
    upload.append("metadata", JSON.stringify({fields:Object.fromEntries(fields), documents, choices}));
    const response = await api.fetchApi(address, {method:"POST", body:upload});
    await readReply(response, "Image archive unavailable.");
    return response;
}

export async function importedImages(api, q, page) {
    return readReply(await api.fetchApi(address + "?" + new URLSearchParams({q, page})), "Could not load images.");
}

export function importedImageUrl(api, digest) {
    return api.apiURL(address + "?" + new URLSearchParams({digest}));
}

// The workflow and API prompt embedded in an image, when present.
export function imageDocuments(fields) {
    const documents = {};
    for (const key of ["workflow", "prompt"]) {
        const data = metadataObject(fields.get(key));
        if (data) documents[key] = data;
    }
    return documents;
}
