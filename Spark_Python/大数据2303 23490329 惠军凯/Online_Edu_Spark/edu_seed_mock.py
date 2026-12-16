# edu_seed_mock.py
# 无集群演示脚本（可选）：不启动 Kafka / Spark 时，先把"模拟数据 + 分析结果"灌入 MySQL，
# 让 web_server.py 大屏和 FineBI 报表可以直接看到效果，也方便课堂讲解表结构与指标口径。
# 用法：python edu_seed_mock.py [记录数，默认 3000]
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta

from edu_common import (
    QUESTIONS, SUBJECT_WHITELIST, TOP_N, HOT_QUESTION_THRESHOLD,
    explain_record, mock_answer_records, mysql_conn,
)

N = int(sys.argv[1]) if len(sys.argv) > 1 else 3000
now = datetime.now()
window_start = now.replace(second=0, microsecond=0) - timedelta(minutes=now.minute % 5)


def main():
    records = mock_answer_records(N, dirty_rate=0.05, seed=2023)
    valid = [r for r in records if not explain_record(r)]
    dirty = [r for r in records if explain_record(r)]

    # ---------- 1. 题目答题量、每位学生的最低分题 ----------
    answered_cnt = Counter(r["question_id"] for r in valid)

    min_by_student = {}
    for r in valid:
        sid = r["student_id"]
        if sid not in min_by_student or r["score"] < min_by_student[sid]["score"]:
            min_by_student[sid] = r

    # 每个科目的题目按答题热度降序，用于模拟"ALS 推荐出来的热门题目"
    subject_questions = defaultdict(list)
    for q, s in QUESTIONS.items():
        subject_questions[s].append(q)
    for s in subject_questions:
        subject_questions[s].sort(key=lambda q: -answered_cnt[q])

    # ---------- 2. 实时推荐结果 t_recommended ----------
    rec_rows = []
    for sid, r in min_by_student.items():
        pool = [q for q in subject_questions.get(r["subject_id"], [])
                if q != r["question_id"]][:TOP_N]
        r["_recs"] = pool
        rec_rows.append((sid, r["textbook_id"], r["grade_id"], r["subject_id"], r["chapter_id"],
                         r["question_id"], r["score"], r["answer_time"], r["ts"],
                         ",".join(pool)))

    # ---------- 3. 离线指标 hot_question / frequency_question ----------
    # 热点题：该科目下答题人次 >= 阈值的不同题目数（同一题只算一次）
    hot_cnt = {}
    for s in SUBJECT_WHITELIST:
        hot_cnt[s] = len([q for q in subject_questions[s]
                          if answered_cnt[q] >= HOT_QUESTION_THRESHOLD])
    # 推荐总次数：该科目题目被推荐的总次数
    rec_cnt = Counter()
    for sid, r in min_by_student.items():
        for q in r["_recs"]:
            rec_cnt[QUESTIONS[q]] += 1

    # ---------- 4. 大屏实时快照 ----------
    grade_cnt = Counter(r["grade_id"] for r in valid)
    hot_rows = []
    for s in SUBJECT_WHITELIST:
        for idx, q in enumerate(subject_questions[s][:TOP_N], 1):
            hot_rows.append((window_start, s, q, answered_cnt[q], idx))

    avg_score = round(sum(r["score"] for r in valid) / max(1, len(valid)), 2)
    index_rows = [(now - timedelta(seconds=(24 - i) * 5),
                   int(len(valid) * (24 - i) / 24.0) + 1, 6.5, len(dirty) // 24)
                  for i in range(24, 0, -1)]
    index_rows.append((now, len(valid), avg_score, len(dirty)))

    today = now.strftime("%Y-%m-%d")
    ads_rows = []
    for s in SUBJECT_WHITELIST:
        sub_valid = [r for r in valid if r["subject_id"] == s]
        ads_rows.append((today, s, len(sub_valid), len(set(r["student_id"] for r in sub_valid)),
                         round(sum(r["score"] for r in sub_valid) / max(1, len(sub_valid)), 2),
                         hot_cnt.get(s, 0)))

    # ---------- 5. 写库 ----------
    conn = mysql_conn()
    cur = conn.cursor()
    try:
        for t in ["t_recommended", "realtime_subject_hot", "realtime_active_grade",
                  "realtime_student_min_score", "edu_warn_log", "realtime_edu_index",
                  "hot_question", "frequency_question", "ads_edu_subject_report"]:
            cur.execute("DELETE FROM {}".format(t))

        cur.executemany(
            "INSERT INTO t_recommended (student_id, textbook_id, grade_id, subject_id, chapter_id,"
            " question_id, score, answer_time, ts, recommendations)"
            " VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)", rec_rows)
        cur.executemany(
            "INSERT INTO hot_question (subject_id, hot_question_count) VALUES (%s,%s)",
            [(s, hot_cnt.get(s, 0)) for s in SUBJECT_WHITELIST])
        cur.executemany(
            "INSERT INTO frequency_question (subject_id, frequency) VALUES (%s,%s)",
            [(s, rec_cnt.get(s, 0)) for s in SUBJECT_WHITELIST])
        cur.executemany(
            "INSERT INTO ads_edu_subject_report (dt, subject_id, answer_cnt, student_cnt,"
            " avg_score, hot_question_count) VALUES (%s,%s,%s,%s,%s,%s)", ads_rows)
        cur.executemany(
            "INSERT INTO realtime_edu_index (`current_time`, total_answer_cnt, avg_score, error_count)"
            " VALUES (%s,%s,%s,%s)", index_rows)
        cur.executemany(
            "INSERT INTO realtime_subject_hot"
            " (window_start, subject_id, question_id, hot_count, row_num)"
            " VALUES (%s,%s,%s,%s,%s)", hot_rows)
        cur.executemany(
            "INSERT INTO realtime_active_grade (window_start, grade_id, answer_cnt) VALUES (%s,%s,%s)",
            [(window_start, g, c) for g, c in grade_cnt.most_common()])
        cur.executemany(
            "INSERT INTO realtime_student_min_score (student_id, question_id, subject_id,"
            " min_score, answer_time) VALUES (%s,%s,%s,%s,%s)",
            [(sid, r["question_id"], r["subject_id"], r["score"], r["answer_time"])
             for sid, r in min_by_student.items()])
        cur.executemany(
            "INSERT INTO edu_warn_log (student_id, question_id, subject_id, score, answer_time, reason)"
            " VALUES (%s,%s,%s,%s,%s,%s)",
            [(r["student_id"], r["question_id"], r["subject_id"], r["score"], r["answer_time"],
              ",".join(explain_record(r))) for r in dirty])
        conn.commit()
    finally:
        cur.close()
        conn.close()

    print("[OK] 演示数据写入完成（{} 条模拟答题，正常 {} 条，异常 {} 条）".format(N, len(valid), len(dirty)))
    print("     t_recommended: {} 条, 热点题: {} 条, 活跃年级: {} 个, 异常日志: {} 条".format(
        len(rec_rows), len(hot_rows), len(grade_cnt), len(dirty)))
    print("     hot_question: {}".format({s: hot_cnt.get(s, 0) for s in SUBJECT_WHITELIST}))
    print("     frequency_question: {}".format({s: rec_cnt.get(s, 0) for s in SUBJECT_WHITELIST}))
    print("     下一步：python web_server.py 打开大屏 http://127.0.0.1:5001")


if __name__ == "__main__":
    main()
