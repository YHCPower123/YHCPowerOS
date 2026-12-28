"""Sign-in codes that the platform draws itself: an ordinary link.

WeChat opens a mini program by the beginning of a link (扫普通链接二维码打开小程序), so the beginning names whose mini
program it is. `OURS` is the site's own. The rule at WeChat and its check file have to exist before the owner switches
to these codes in the admin; until then the sign-in pages show mini program codes.
"""
import base64
import io

OURS = "main"  # A customer with a mini program of its own gets a name of its own, and enters its own rule at WeChat.
OWNER = "[a-z0-9-]{1,32}"
FOLDER = "/auth/wechat/go/"
TRIAL = "test"  # Scanned by the owner: the mini program answers that the rule works.
MINI_PAGE = "pages/workspace/index"


def prefix(origin: str, owner: str = OURS) -> str:
    """What the owner enters as the rule. The slash at the end makes WeChat accept everything below."""
    return f"{origin}{FOLDER}{owner}/"


def link_qr(link: str) -> str:
    """A PNG, because installed desktop programs refuse other kinds."""
    import qrcode
    code = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=10, border=2)
    code.add_data(link)
    output = io.BytesIO()
    code.make_image().save(output, format="PNG")
    return "data:image/png;base64," + base64.b64encode(output.getvalue()).decode("ascii")
