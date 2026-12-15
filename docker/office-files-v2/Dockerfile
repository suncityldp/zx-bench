FROM debian:12-slim

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    PYTHONDONTWRITEBYTECODE=1 \
    HOME=/tmp

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
      ca-certificates \
      fontconfig \
      fonts-dejavu-core \
      fonts-wqy-zenhei \
      libreoffice-calc \
      libreoffice-impress \
      libreoffice-writer \
      poppler-utils \
      python3 \
      python3-pip \
      tesseract-ocr \
      tesseract-ocr-chi-sim \
      tesseract-ocr-eng \
    && ln -sf /usr/bin/python3 /usr/local/bin/python \
    && fc-cache -fv \
    && rm -rf /var/lib/apt/lists/*

RUN python3 -m pip install --no-cache-dir --break-system-packages \
      "openpyxl>=3.1.2,<4" \
      "python-docx>=1.1.0,<2" \
      "python-pptx>=1.0.2,<2" \
      "pypdf>=5.0.0,<6" \
      "reportlab>=4.2.0,<5" \
      "pdfplumber>=0.11.4,<1" \
      "Pillow>=10.4.0,<12" \
      "PyYAML>=6.0.1,<7" \
      "lxml>=5.2.0,<6"

WORKDIR /tmp
CMD ["python3"]
