# ADR 0005: OTP limits per identifier, looser per IP

**Status:** accepted (M1)

A broker office of 20 people often shares one public IP. A strict per-IP OTP limit would lock the whole
office out on a busy morning. Instead:

- Per email or phone (blind-indexed key): 5 codes per 10 minutes (`LIMITS.otpSend`). Extra requests get
  the same success response and send nothing, so the endpoint reveals neither the limit nor whether an
  account exists.
- Per IP (Better Auth): 40 sends and 60 verifies per 10 minutes.
- Each code allows 5 attempts and expires after 5 minutes.
