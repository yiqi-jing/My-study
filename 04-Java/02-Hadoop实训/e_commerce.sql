CREATE DATABASE E_commerce;

use E_commerce;

--创建电商信息表
CREATE TABLE if NOT exists Customers(
  Transaction_ID                INT COMMENT"交易ID",
  Customer_ID                   INT COMMENT"客户ID",
  Name                          VARCHAR(100) COMMENT"客户姓名",
  Email                         VARCHAR(100) COMMENT"客户电子邮箱",
  Phone                         VARCHAR(20) COMMENT"客户电话",
  Address                       VARCHAR(255) COMMENT"客户地址",
  City                          VARCHAR(50) COMMENT"客户所在城市",
  State                         VARCHAR(50) COMMENT"客户所在州/省",
  Zipcode                       VARCHAR(20) COMMENT"客户的邮政编码",
  Country                       VARCHAR(50) COMMENT"客户所在国家",
  Age                           INT COMMENT"客户年龄",
  Gender                        VARCHAR(10) COMMENT"客户性别",
  Income                        VARCHAR(10) COMMENT"客户收入",
  Customer_Segment              VARCHAR(50) COMMENT"客户细分",
  Transaction_Year              INT COMMENT"交易年份",
  Transaction_Month             INT COMMENT"交易月份",
  Transaction_Day               INT COMMENT"交易日期",
  Transaction_Time              string COMMENT"交易时间",
  Amount                        string COMMENT"交易金额",
  Product_Category              VARCHAR(100) COMMENT"产品类别",
  Product_Brand                 VARCHAR(100) COMMENT"产品品牌",
  Product_Type                  VARCHAR(100) COMMENT"产品类型",
  Feedback                      VARCHAR(255) COMMENT"客户反馈",
  Shipping_Method               VARCHAR(50) COMMENT"运输方式",
  Payment_Method                VARCHAR(50) COMMENT"支付方式",
  Order_Status                  VARCHAR(50) COMMENT"订单状态",
  Ratings                       string COMMENT"客户评分",
  products                      string COMMENT"产品列表"
)COMMENT"电商销售原始初数据"
row format delimited 
fields terminated by ',';

--从hdfs中导入清洗后的数据到表中
load data inpath '/user/retail/cleaned/part-m-00000'
INTO table E_commerce.Customers;

--验证数据是否导入成功  
SELECT COUNT(*) FROM customers;

--对数据进行筛选（Amount<=0或Customer_ID=NULL）
SELECT * FROM customers
WHERE Name IS NULL;



--2.基础数据分析
--2.1总销售额，平均单价创建新表
CREATE TABLE if NOT exists Sales_Summary 
COMMENT"电商销售总额和平均单价"
AS
SELECT 
  SUM(CAST(Amount AS string)) AS Total_Sales,
  AVG(CAST(Amount AS string)) AS Average_Price
FROM Customers;
--验证总销售额和平均单价
SELECT * FROM Sales_Summary;



--2.2客户消费排行：显示前十客户名字和消费总额，降序，创建新表
CREATE TABLE if NOT exists Customer_Consumption_Rank
COMMENT"客户消费排行（姓名）"
AS
SELECT
    Name,
    SUM(Amount) AS Total_Consumption
FROM Customers
GROUP BY Name
ORDER BY Total_Consumption DESC
LIMIT 10;
--验证客户消费排行
SELECT * FROM Customer_Consumption_Rank;

CREATE TABLE if NOT exists Customer_Consumption_Rank1
COMMENT"客户消费排行（ID）"
AS
SELECT
    Customer_ID,
    SUM(Amount) AS Total_Consumption
FROM Customers
GROUP BY Customer_ID
ORDER BY Total_Consumption DESC
LIMIT 10;
--验证客户消费排行
SELECT * FROM Customer_Consumption_Rank1;


--3.商品销售分析
--3.1热门商品类别：显示前5中热门商品类别及销售量
CREATE TABLE if NOT exists Popular_Product_Categories
COMMENT"热门商品类别"
AS
SELECT 
    Product_Category,
    COUNT(*) AS Sales_Count
FROM Customers
GROUP BY Product_Category
ORDER BY Sales_Count DESC
LIMIT 5;
--验证热门商品类别
SELECT * FROM Popular_Product_Categories;


--3.2各类别商品销售额排名：显示商品类别，销售总额和排名（降序）
CREATE TABLE if NOT exists Product_Category_Sales_Rank
COMMENT"各类别商品销售额排名"
AS
SELECT 
    -- 商品类别，各类别销售总额及其排名
    Product_Category,
    SUM(CAST(Amount AS string)) AS Total_Sales,--理应将其转换为标准数字格式（DEVIMAL），但发现STRING也可以求和。
    --RANK（）为窗口函数，给每一行分配排名 OVER（）按照从高到低，分配排名。
    RANK() OVER (ORDER BY SUM(CAST(Amount AS string)) DESC) AS Sales_Rank
FROM Customers
GROUP BY Product_Category
ORDER BY Total_Sales DESC;
--验证各类别商品销售额排名
SELECT * FROM Product_Category_Sales_Rank;


--4支付方式分析：各支付方式使用情况
CREATE TABLE if NOT exists Payment_Method_Usage
COMMENT"支付方式使用情况"
AS
SELECT 
    Payment_Method,
    COUNT(*) AS Usage_Count
FROM Customers
where Payment_Method IS NOT NULL
GROUP BY Payment_Method
ORDER BY Usage_Count DESC;
--验证支付方式使用情况
SELECT * FROM Payment_Method_Usage;



--5用户分析画像
--5.1不同年龄段消费能力：显示年龄段，平均消费总额、平均评分。按年龄段分组（20以下，20-30岁、31-40岁、40岁以上）
CREATE TABLE if NOT exists Age_Group_Consumption
COMMENT"不同年龄段消费能力"
AS
SELECT 
    CASE 
        WHEN Age < 20 THEN '20以下'
        WHEN Age BETWEEN 20 AND 30 THEN '20-30岁'
        WHEN Age BETWEEN 31 AND 40 THEN '31-40岁'
        ELSE '40岁以上'
    END AS Age_Group,
    AVG(CAST(Amount AS string)) AS Average_Consumption,
    AVG(CAST(Ratings AS string)) AS Average_Rating
FROM Customers
GROUP BY 
    CASE 
        WHEN Age < 20 THEN '20以下'
        WHEN Age BETWEEN 20 AND 30 THEN '20-30岁'
        WHEN Age BETWEEN 31 AND 40 THEN '31-40岁'
        ELSE '40岁以上'
    END
ORDER BY Age_Group;
--验证不同年龄段消费能力
SELECT * FROM Age_Group_Consumption;

--5.2高价值客户画像：统计客户消费总额，超过5000元的客户的平均年龄，平均消费额
CREATE TABLE if NOT exists High_Value_Customer_Profile
COMMENT"高价值客户画像"
AS
SELECT
    AVG(Age) AS Average_Age,
    AVG(CAST(Amount AS string)) AS Average_Consumption
FROM Customers
WHERE Name IN (
    SELECT Name
    FROM Customers
    GROUP BY Name
    HAVING SUM(CAST(Amount AS string)) > 5000
);

--验证高价值客户画像
SELECT * FROM High_Value_Customer_Profile;

--6.运营情况
--6.1月度消费趋势：按年、月统计消费总额
CREATE TABLE if NOT exists Monthly_Consumption_Trend
COMMENT"月度消费趋势"
AS
SELECT 
    Transaction_Year,
    Transaction_Month,
    SUM(CAST(Amount AS string)) AS Total_Consumption
FROM Customers
GROUP BY Transaction_Year, Transaction_Month
ORDER BY Transaction_Year, Transaction_Month;
--验证月度消费趋势
SELECT * FROM Monthly_Consumption_Trend;

--6.2退货率分析：各商品类别退货率（发货：Shipped 退货中：Processing 待处理：Pending 已签收：Delivered）
CREATE TABLE if NOT exists Return_Rate_Analysis
COMMENT"退货率分析"
AS
SELECT 
    Product_Category,
    COUNT(CASE WHEN Order_Status = 'Processing' THEN 1 END) AS Return_Count,
    COUNT(*) AS Total_Count,
    (COUNT(CASE WHEN Order_Status = 'Processing' THEN 1 END) / COUNT(*)) * 100 AS Return_Rate
FROM Customers
GROUP BY Product_Category
ORDER BY Return_Rate DESC;
--验证退货率分析
SELECT * FROM Return_Rate_Analysis;
