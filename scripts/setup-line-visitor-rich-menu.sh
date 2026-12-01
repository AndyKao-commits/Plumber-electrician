#!/usr/bin/env bash
# Create and upload the visitor Rich Menu through LINE Messaging API.
#
# Required:
#   export LINE_CHANNEL_ACCESS_TOKEN='...'
#
# Usage:
#   ./scripts/setup-line-visitor-rich-menu.sh /absolute/path/to/visitor-rich-menu.png
#
# Optional:
#   SET_DEFAULT=1 ./scripts/setup-line-visitor-rich-menu.sh /path/to/image.png
#
# By default this script DOES NOT replace the current default Rich Menu.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SPEC="$ROOT/docs/line-visitor-rich-menu.json"
IMAGE="${1:-}"
TOKEN="${LINE_CHANNEL_ACCESS_TOKEN:-}"
SET_DEFAULT="${SET_DEFAULT:-0}"

if [[ -z "$IMAGE" ]]; then
  echo "Usage: $0 /path/to/visitor-rich-menu.png" >&2
  exit 1
fi

if [[ ! -f "$IMAGE" ]]; then
  echo "Image not found: $IMAGE" >&2
  exit 1
fi

if [[ -z "$TOKEN" ]]; then
  echo "Missing LINE_CHANNEL_ACCESS_TOKEN." >&2
  echo "Run: export LINE_CHANNEL_ACCESS_TOKEN='your-token'" >&2
  exit 1
fi

if [[ ! -f "$SPEC" ]]; then
  echo "Spec not found: $SPEC" >&2
  exit 1
fi

case "$IMAGE" in
  *.png|*.PNG) CONTENT_TYPE="image/png" ;;
  *.jpg|*.JPG|*.jpeg|*.JPEG) CONTENT_TYPE="image/jpeg" ;;
  *)
    echo "Image must be PNG or JPEG." >&2
    exit 1
    ;;
esac

if command -v stat >/dev/null 2>&1; then
  if stat -f%z "$IMAGE" >/dev/null 2>&1; then
    IMAGE_BYTES="$(stat -f%z "$IMAGE")"
  else
    IMAGE_BYTES="$(stat -c%s "$IMAGE")"
  fi
  if (( IMAGE_BYTES > 1048576 )); then
    echo "Image is larger than LINE's 1 MB limit: ${IMAGE_BYTES} bytes" >&2
    exit 1
  fi
fi

echo "Validating Rich Menu JSON..."
curl --fail-with-body --silent --show-error \
  -X POST "https://api.line.me/v2/bot/richmenu/validate" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary "@$SPEC" >/dev/null

echo "Creating Rich Menu..."
CREATE_RESPONSE="$(curl --fail-with-body --silent --show-error \
  -X POST "https://api.line.me/v2/bot/richmenu" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary "@$SPEC")"

RICH_MENU_ID="$(
  printf '%s' "$CREATE_RESPONSE" |
  python3 -c 'import json,sys; print(json.load(sys.stdin).get("richMenuId",""))'
)"

if [[ -z "$RICH_MENU_ID" ]]; then
  echo "LINE did not return richMenuId." >&2
  echo "$CREATE_RESPONSE" >&2
  exit 1
fi

echo "Created: $RICH_MENU_ID"

cleanup_menu() {
  echo "Upload failed. Removing incomplete Rich Menu: $RICH_MENU_ID" >&2
  curl --silent --show-error -X DELETE \
    "https://api.line.me/v2/bot/richmenu/$RICH_MENU_ID" \
    -H "Authorization: Bearer $TOKEN" >/dev/null || true
}
trap cleanup_menu ERR

echo "Uploading image..."
curl --fail-with-body --silent --show-error \
  -X POST "https://api-data.line.me/v2/bot/richmenu/$RICH_MENU_ID/content" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: $CONTENT_TYPE" \
  --data-binary "@$IMAGE" >/dev/null

trap - ERR

echo
echo "Visitor Rich Menu is ready:"
echo "  richMenuId: $RICH_MENU_ID"
echo "  image:      $IMAGE"
echo "  default:    not changed"

if [[ "$SET_DEFAULT" == "1" ]]; then
  echo
  echo "SET_DEFAULT=1 detected — setting visitor menu as Messaging API default..."
  curl --fail-with-body --silent --show-error \
    -X POST "https://api.line.me/v2/bot/user/all/richmenu/$RICH_MENU_ID" \
    -H "Authorization: Bearer $TOKEN" >/dev/null
  echo "Default Rich Menu updated: $RICH_MENU_ID"
else
  echo
  echo "Not setting default yet, to avoid replacing the current employee menu."
  echo "When employee per-user menus are protected, run:"
  echo "  curl -X POST \"https://api.line.me/v2/bot/user/all/richmenu/$RICH_MENU_ID\" -H \"Authorization: Bearer \\$LINE_CHANNEL_ACCESS_TOKEN\""
fi
