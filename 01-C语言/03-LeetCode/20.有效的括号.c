/*
 * @lc app=leetcode.cn id=20 lang=c
 *
 * [20] 有效的括号
 */

// @lc code=start
#include <stdbool.h>
#include <string.h>

char pairs(char a) {
    if(a == '}') return '{';
    if(a == ']') return '[';
    if(a == ')') return '(';
    return 0;
}

bool isValid(char* s) {
    int n = strlen(s);
    if(n % 2 == 1) {
        return false;
    }
    int stk[n + 1], top= 0;
}
// @lc code=end
