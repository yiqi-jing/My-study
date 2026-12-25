/*
 * @lc app=leetcode.cn id=21 lang=c
 *
 * [21] 合并两个有序链表
 *
 * https://leetcode.cn/problems/merge-two-sorted-lists/description/
 *
 * algorithms
 * Easy (68.32%)
 * Likes:    4161
 * Dislikes: 0
 * Total Accepted:    2.7M
 * Total Submissions: 3.9M
 * Testcase Example:  '[1,2,4]\n[1,3,4]'
 *
 * 给定两个已排序链表的头节点 list1 和 list2。
 * 
 * 将这两个链表合并为一个 有序链表。合并后的链表必须包含原来两个链表的所有节点，并通过重新调整节点之间的链接，使节点值按照非递减顺序排列。
 * 
 * 返回 合并后链表的头节点。
 * 
 * 
 * 
 * 示例 1：
 * 
 * 
 * 输入：l1 = [1,2,4], l2 = [1,3,4]
 * 输出：[1,1,2,3,4,4]
 * 
 * 
 * 示例 2：
 * 
 * 
 * 输入：l1 = [], l2 = []
 * 输出：[]
 * 
 * 
 * 示例 3：
 * 
 * 
 * 输入：l1 = [], l2 = [0]
 * 输出：[0]
 * 
 * 
 * 
 * 
 * 提示：
 * 
 * 
 * 两个链表的节点数目范围是 [0, 50]
 * -100 <= Node.val <= 100
 * l1 和 l2 均按 非递减顺序 排列
 * 
 * 
 */

// @lc code=start
/**
 * Definition for singly-linked list.
 * struct ListNode {
 *     int val;
 *     struct ListNode *next;
 * };
 */
struct ListNode* mergeTwoLists(struct ListNode* list1, struct ListNode* list2) {
    struct ListNode dummy; //use dummy node to avoid null pointer
    struct ListNode* tail = &dummy;
    while (list1 && list2){
        if (list1->val < list2->val){
            tail->next = list1;
            list1 = list1->next;
        }else{
            tail->next = list2;
            list2 = list2->next;
        }
        tail = tail->next;
    }
    tail->next = list1 ? list1 : list2;
    return dummy.next;
}
// @lc code=end

