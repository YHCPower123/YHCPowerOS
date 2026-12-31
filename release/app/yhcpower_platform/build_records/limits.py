"""The two bounds that are not in the admin. How large a file may be, how much room each kind of account has and what more
room costs is set in 总后台 → 功能权限 → 工程文件 (account_access/models.py, build_space_terms in the database)."""
MB, GB = 1024 ** 2, 1024 ** 3
MOST_FILE = 20 * MB   # The largest size that the admin may allow: a file is in memory while it is sent.
SITE = 1 * GB         # Everything on the data disk of this server. What lies in the bucket does not count.
