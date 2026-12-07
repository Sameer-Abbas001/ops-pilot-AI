from __future__ import annotations

from pathlib import PurePosixPath
from typing import Annotated
from zipfile import BadZipFile, ZipFile

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from markitdown import DocumentConverter, StreamInfo
from markitdown.converters import (
    CsvConverter,
    DocxConverter,
    HtmlConverter,
    PdfConverter,
    PlainTextConverter,
    PptxConverter,
    XlsConverter,
    XlsxConverter,
)
from pydantic import BaseModel

from app.agents.document_processor.models import DocumentProcessorOutput
from app.api.deps import get_optional_user
from app.db.models import User
from logger import logger
from settings import settings

router = APIRouter()
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_OFFICE_ARCHIVE_BYTES = 64 * 1024 * 1024
OFFICE_ARCHIVES = {".docx", ".pptx", ".xlsx"}
CONVERTERS: dict[str, type[DocumentConverter]] = {
    ".csv": CsvConverter,
    ".docx": DocxConverter,
    ".htm": HtmlConverter,
    ".html": HtmlConverter,
    ".md": PlainTextConverter,
    ".markdown": PlainTextConverter,
    ".pdf": PdfConverter,
    ".pptx": PptxConverter,
    ".txt": PlainTextConverter,
    ".xls": XlsConverter,
    ".xlsx": XlsxConverter,
}


class DocumentConversionResponse(BaseModel):
    documents: list[DocumentProcessorOutput]
    combined_markdown: str


def _convert_upload(upload: UploadFile) -> DocumentProcessorOutput:
    filename = PurePosixPath((upload.filename or "").replace("\\", "/")).name
    extension = PurePosixPath(filename).suffix.lower()
    converter = CONVERTERS.get(extension)
    if converter is None:
        raise HTTPException(
            415,
            "Unsupported document type. Use PDF, DOCX, PPTX, XLS, XLSX, HTML, Markdown, CSV, or TXT.",
        )

    size = upload.file.seek(0, 2)
    upload.file.seek(0)
    if size > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Each document must be 10 MiB or smaller.")
    if size == 0:
        raise HTTPException(422, f"{filename} is empty.")

    if extension in OFFICE_ARCHIVES:
        try:
            with ZipFile(upload.file) as archive:
                entries = archive.infolist()
                expanded_size = sum(entry.file_size for entry in entries)
                if len(entries) > 4096 or expanded_size > MAX_OFFICE_ARCHIVE_BYTES:
                    raise HTTPException(413, f"{filename} expands beyond the document size limit.")
        except BadZipFile as exc:
            raise HTTPException(422, f"{filename} is not a valid Office document.") from exc
        upload.file.seek(0)

    try:
        result = converter().convert(upload.file, StreamInfo(extension=extension))
    except Exception as exc:
        logger.warning("Document conversion failed for %s: %s", extension, type(exc).__name__)
        raise HTTPException(422, f"Could not read {filename}. Check that the file opens.") from exc

    markdown = result.markdown.strip()
    if len(markdown) > settings.MAX_DOCUMENT_CONTEXT_LENGTH:
        raise HTTPException(413, f"{filename} exceeds the analysis text limit. Split it into smaller files.")
    if not markdown:
        raise HTTPException(422, f"{filename} has no readable text.")

    return DocumentProcessorOutput(
        filename=filename,
        markdown=markdown,
        chunks=1,
        characters=len(markdown),
        mime_type=upload.content_type,
    )


@router.post("/convert", response_model=DocumentConversionResponse)
def convert_documents(
    files: Annotated[list[UploadFile], File(min_length=1, max_length=5)],
    current_user: User | None = Depends(get_optional_user),
) -> DocumentConversionResponse:
    if current_user is None and not settings.ALLOW_GUEST_ANALYSIS:
        raise HTTPException(401, "Sign in to upload documents.")
    documents = [_convert_upload(upload) for upload in files]
    combined = "\n\n---\n\n".join(document.markdown for document in documents)
    if len(combined) > settings.MAX_DOCUMENT_CONTEXT_LENGTH:
        raise HTTPException(413, "The files exceed the combined analysis text limit. Upload fewer files at once.")
    return DocumentConversionResponse(documents=documents, combined_markdown=combined)
