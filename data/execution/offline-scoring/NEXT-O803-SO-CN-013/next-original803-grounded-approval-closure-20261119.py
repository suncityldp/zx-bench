import sqlite3
FUNCTIONS = {'count', 'row_number', 'json_each', 'json_group_array', 'json_array', 'json_insert', 'json_remove',
             'json_extract', 'json_quote', 'json_valid', 'json_object', 'json_group_object', 'json_array_length',
             'coalesce', 'ifnull', 'printf', 'instr', 'substr', 'replace', 'length', 'max', 'min', 'sum', 'concat',
             'concat_ws', 'group_concat', 'dense_rank', 'rank', 'typeof', 'glob', 'like', 'iif', 'if', 'hex',
             'unicode', 'char', 'upper', 'lower', 'trim', 'unhex', 'jsonb', 'jsonb_array', 'jsonb_extract',
             'jsonb_insert', 'jsonb_group_array', 'jsonb_object', 'jsonb_group_object'}
def authorize(action, first, second, database, caller):
    if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_RECURSIVE, sqlite3.SQLITE_READ):
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_OK if action == sqlite3.SQLITE_FUNCTION and second in FUNCTIONS else sqlite3.SQLITE_DENY
