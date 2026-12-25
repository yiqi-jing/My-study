/*
 * @lc app=leetcode.cn id=26 lang=c
 *
 * [26] 删除有序数组中的重复项
 *
 * https://leetcode.cn/problems/remove-duplicates-from-sorted-array/description/
 *
 * algorithms
 * Easy (58.76%)
 * Likes:    4041
 * Dislikes: 0
 * Total Accepted:    2.5M
 * Total Submissions: 4.3M
 * Testcase Example:  '[1,1,2]'
 *
 * 给定一个按 非递减顺序 排列的整数数组 nums。设 k 为 nums 中不同元素的数量。
 * 
 * 你的任务是：
 * 
 * 
 * 原地 修改 nums，使其前 k 个元素按照排序顺序包含每个不同的值，且每个值恰好出现一次。
 * 返回 k。
 * 
 * 
 * 只会检查 nums 的前 k 个元素。剩余元素可以是任意值，并且你不需要改变数组的长度。
 * 
 * 自定义判题：
 * 
 * 判题程序将使用以下代码测试你的解答：
 * 
 * 
 * int[] nums = [...]; // 输入数组
 * int[] expectedNums = [...]; // 长度正确的预期答案
 * 
 * int k = removeDuplicates(nums); // 调用你的实现
 * 
 * assert k == expectedNums.length;
 * for (int i = 0; i < k; i++) {
 * ⁠   assert nums[i] == expectedNums[i];
 * }
 * 
 * 
 * 如果所有断言都通过，那么你的解答将被 接受。
 * 
 * 
 * 
 * 示例 1：
 * 
 * 
 * 输入：nums = [1,1,2]
 * 输出：2, nums = [1,2,_]
 * 解释：你的函数应该返回 k = 2，并且 nums 的前两个元素分别为 1 和 2。
 * 返回的 k 之后的元素是什么并不重要（因此用下划线表示）。
 * 
 * 
 * 示例 2：
 * 
 * 
 * 输入：nums = [0,0,1,1,1,2,2,3,3,4]
 * 输出：5, nums = [0,1,2,3,4,_,_,_,_,_]
 * 解释：你的函数应该返回 k = 5，并且 nums 的前五个元素分别为 0、1、2、3 和 4。
 * 返回的 k 之后的元素是什么并不重要（因此用下划线表示）。
 * 
 * 
 * 
 * 
 * 提示：
 * 
 * 
 * 1 <= nums.length <= 3 * 10^4
 * -100 <= nums[i] <= 100
 * nums 已按 非递减 顺序排列。
 * 
 * 
 */

// @lc code=start
int removeDuplicates(int* nums, int numsSize) {
    for (int i = 1; i<numsSize; i++){
        if(nums[i] == nums[i-1] && i+1 != numsSize){
            for(int j = i+1, k=i; i<numsSize; j++, k++){
                nums[k] = nums[j];
            }
            numsSize--;
            i--;
        }
    }
    if (numsSize > 1 && nums[numsSize-1] == nums[numsSize-2])numsSize--;
    return numsSize;
}
// @lc code=end

